#include "PluginProcessor.h"
#include "PluginEditor.h"

OverwoundProcessor::OverwoundProcessor()
    : AudioProcessor (BusesProperties()
                          .withInput  ("Input",  juce::AudioChannelSet::stereo(), true)
                          .withOutput ("Output", juce::AudioChannelSet::stereo(), true))
{
}

void OverwoundProcessor::prepareToPlay (double sampleRate, int samplesPerBlock)
{
    monitor.prepare (sampleRate);
    limiterGain = 1;
    holdSamples = (int) (0.010 * sampleRate);
    holdLeft = 0;
    releaseStep = (float) (1.0 - std::exp (-1.0 / (0.08 * sampleRate)));
    practice.prepare (sampleRate, samplesPerBlock);
}

bool OverwoundProcessor::isBusesLayoutSupported (const BusesLayout& layouts) const
{
    const auto out = layouts.getMainOutputChannelSet();

    if (out != juce::AudioChannelSet::mono() && out != juce::AudioChannelSet::stereo())
        return false;

    return layouts.getMainInputChannelSet() == out;
}

void OverwoundProcessor::processBlock (juce::AudioBuffer<float>& buffer, juce::MidiBuffer&)
{
    juce::ScopedNoDenormals noDenormals;

    // Audio passes straight through; clear any extra outputs.
    for (auto ch = getTotalNumInputChannels(); ch < getTotalNumOutputChannels(); ++ch)
        buffer.clear (ch, 0, buffer.getNumSamples());

    const auto numSamples = buffer.getNumSamples();

    auto peakOf = [&buffer, numSamples]
    {
        float peak = 0.0f;
        for (int ch = 0; ch < buffer.getNumChannels(); ++ch)
            peak = juce::jmax (peak, buffer.getMagnitude (ch, 0, numSamples));
        return peak;
    };

    auto storeMax = [] (std::atomic<float>& target, float value)
    {
        auto prev = target.load();
        while (value > prev && ! target.compare_exchange_weak (prev, value)) {}
    };

    if (buffer.getNumChannels() > 0 && monitor.enabled.load())
    {
        const auto play = practice.getState();
        monitor.push (buffer.getReadPointer (0), buffer.getReadPointer (buffer.getNumChannels()-1), numSamples,
                      play.isPlaying && !play.resting && play.countRemaining == 0 ? play.position : -1, play.speed);
    }

    rawPeak.push (peakOf());
    // Mix: the live signal (guitar / amp), ramped to avoid clicks.
    const auto inTarget = inputGainTarget.load();
    buffer.applyGainRamp (0, numSamples, inputGainCurrent, inTarget);
    inputGainCurrent = inTarget;
    storeMax (inputPeak, peakOf());
    float energy = 0;
    for (int ch = 0; ch < buffer.getNumChannels(); ++ch)
    {
        const auto* samples = buffer.getReadPointer (ch);
        for (int i = 0; i < numSamples; ++i) energy += samples[i] * samples[i];
    }
    guitarRms.add (energy / (float) juce::jmax (1, buffer.getNumChannels()), numSamples);

    // Built-in practice player (adds the slowed-down backing track, if playing).
    practice.process (buffer);

    const auto masterTarget = masterGainTarget.load();
    buffer.applyGainRamp (0, numSamples, masterGainCurrent, masterTarget);
    masterGainCurrent = masterTarget;
    mixPeak.push (peakOf());
    // Linked sample peak limiter. Preserve stereo balance and add no lookahead latency.
    if (limitPeaks.load())
    {
        auto* const* out = buffer.getArrayOfWritePointers();
        for (int i = 0; i < numSamples; ++i)
        {
            float peak = 0;
            for (int ch = 0; ch < buffer.getNumChannels(); ++ch)
                peak = juce::jmax (peak, std::abs (out[ch][i]));
            // Leave ~1.5 dB for downstream conversion/encoding. Hold through
            // adjacent waveform peaks instead of releasing between cycles.
            constexpr float ceiling = 0.84f;
            if (holdLeft > 0) --holdLeft;
            else limiterGain += (1.0f - limiterGain) * releaseStep;
            if (peak * limiterGain > ceiling)
            {
                limiterGain = ceiling / peak;
                holdLeft = holdSamples;
            }
            for (int ch = 0; ch < buffer.getNumChannels(); ++ch) out[ch][i] *= limiterGain;
        }
    }
    else { limiterGain = 1; holdLeft = 0; }
    storeMax (outputPeak, peakOf());
    takeAudio.push (buffer);

    auto* hostPlayHead = getPlayHead();

    if (hostPlayHead == nullptr)
    {
        transportValid = false;
        return;
    }

    const auto position = hostPlayHead->getPosition();

    if (! position.hasValue())
    {
        transportValid = false;
        return;
    }

    const auto hostBpm = position->getBpm();

    if (hostBpm.hasValue() && *hostBpm > 0.0)
        bpm = *hostBpm;

    if (const auto hostPpq = position->getPpqPosition(); hostPpq.hasValue())
        ppq = *hostPpq;
    else if (const auto seconds = position->getTimeInSeconds(); seconds.hasValue())
        ppq = *seconds * bpm.load() / 60.0;

    if (const auto sig = position->getTimeSignature(); sig.hasValue())
    {
        timeSigNumerator = juce::jmax (1, sig->numerator);
        timeSigDenominator = juce::jmax (1, sig->denominator);
    }

    isPlaying = position->getIsPlaying();

    const auto loop = position->getLoopPoints();

    if (loop.hasValue() && loop->ppqEnd > loop->ppqStart)
    {
        loopStartPpq = loop->ppqStart;
        loopEndPpq = loop->ppqEnd;
        isLooping = position->getIsLooping();
    }
    else
    {
        isLooping = false;
    }

    transportValid = true;
}

void OverwoundProcessor::setMix (float inputGain, float masterGain) noexcept
{
    inputGainTarget = juce::jlimit (0.0f, 4.0f, inputGain);
    masterGainTarget = juce::jlimit (0.0f, 4.0f, masterGain);
}

OverwoundProcessor::Levels OverwoundProcessor::takePeakLevels() noexcept
{
    return { inputPeak.exchange (0.0f), outputPeak.exchange (0.0f), rawPeak.take(),
             practice.getSynth().tabPeak.take(), practice.backingPeak.take(), mixPeak.take(),
             guitarRms.take(), practice.getSynth().tabRms.take(), practice.backingRms.take() };
}

void OverwoundProcessor::applyMix (const Session& s)
{
    setMix (s.inputMute ? 0.0f : (float) s.inputGain, (float) s.masterGain);
    practice.setVolume (s.backingMute ? 0.0f : (float) s.volume);
    practice.getSynth().setGain (s.synthMute ? 0.0f : (float) s.synthGain);
}

OverwoundProcessor::Transport OverwoundProcessor::getTransport() const
{
    Transport t;
    t.ppq = ppq.load();
    t.bpm = bpm.load();
    t.timeSigNumerator = timeSigNumerator.load();
    t.timeSigDenominator = timeSigDenominator.load();
    t.isPlaying = isPlaying.load();
    t.isLooping = isLooping.load();
    t.loopStartPpq = loopStartPpq.load();
    t.loopEndPpq = loopEndPpq.load();
    t.isValid = transportValid.load();
    return t;
}

//==============================================================================
OverwoundProcessor::Session OverwoundProcessor::getSession() const
{
    const juce::ScopedLock sl (sessionLock);
    return session;
}

void OverwoundProcessor::setScore (juce::MemoryBlock data, const juce::String& name)
{
    const juce::ScopedLock sl (sessionLock);
    session.scoreData = std::move (data);
    session.scoreName = name;
    session.trackIndex = 0;
    session.loopFromBar = 0;
    session.loopToBar = 0;
    session.loopSettings = {};
    session.trackMix = {};
    session.youtubeId = {};
    session.videoOffset = 0.0;
    session.videoSync = {};
}

void OverwoundProcessor::setViewSettings (const ViewSettings& v)
{
    const juce::ScopedLock sl (sessionLock);
    session.startBar = juce::jlimit (-999, 9999, v.startBar);
    session.trackIndex = juce::jmax (0, v.trackIndex);
    session.zoom = juce::jlimit (0.25, 4.0, v.zoom);
    session.staveProfile = v.staveProfile.isNotEmpty() ? v.staveProfile : juce::String ("default");
    session.loopFromBar = juce::jmax (0, v.loopFromBar);
    session.loopToBar = juce::jmax (session.loopFromBar, v.loopToBar);
    session.loopEnabled = v.loopEnabled;
    session.mode = v.mode == "practice" ? juce::String ("practice") : juce::String ("host");
    session.audioOffset = v.audioOffset;
    session.speed = juce::jlimit (PracticePlayer::minSpeed, PracticePlayer::maxSpeed, v.speed);
    session.volume = juce::jlimit (0.0, 2.0, v.volume);
    session.inputGain = juce::jlimit (0.0, 2.0, v.inputGain);
    session.masterGain = juce::jlimit (0.0, 2.0, v.masterGain);
    session.inputMute = v.inputMute;
    session.backingMute = v.backingMute;
    session.synthGain = juce::jlimit (0.0, 2.0, v.synthGain);
    session.synthMute = v.synthMute;
    session.loopSettings = v.loopSettings.substring (0, 512);
    session.trackMix = v.trackMix;
    session.youtubeId = v.youtubeId.retainCharacters ("abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789-_").substring (0, 32);
    session.videoOffset = juce::jlimit (-36000.0, 36000.0, v.videoOffset);
    session.videoSync = v.videoSync.substring (0, 16384);
    practice.setSpeed (session.speed);
    practice.setScoreOffset (session.audioOffset);
    applyMix (session);
}

bool OverwoundProcessor::setBackingTrack (const juce::File& file, juce::String& error)
{
    if (file == juce::File{})
    {
        practice.clearBackingTrack();
        const juce::ScopedLock sl (sessionLock);
        session.backingTrackPath = {};
        return true;
    }

    if (! practice.loadBackingTrack (file, error))
        return false;

    const juce::ScopedLock sl (sessionLock);
    session.backingTrackPath = file.getFullPathName();
    return true;
}

//==============================================================================
void OverwoundProcessor::getStateInformation (juce::MemoryBlock& destData)
{
    const auto s = getSession();

    juce::XmlElement xml (StorageNames::stateTag);
    xml.setAttribute ("version", 1);
    xml.setAttribute ("scoreName", s.scoreName);
    xml.setAttribute ("startBar", s.startBar);
    xml.setAttribute ("trackIndex", s.trackIndex);
    xml.setAttribute ("zoom", s.zoom);
    xml.setAttribute ("staveProfile", s.staveProfile);
    xml.setAttribute ("loopFromBar", s.loopFromBar);
    xml.setAttribute ("loopToBar", s.loopToBar);
    xml.setAttribute ("loopEnabled", s.loopEnabled);
    xml.setAttribute ("mode", s.mode);
    xml.setAttribute ("backingTrack", s.backingTrackPath);
    xml.setAttribute ("audioOffset", s.audioOffset);
    xml.setAttribute ("speed", s.speed);
    xml.setAttribute ("volume", s.volume);
    xml.setAttribute ("inputGain", s.inputGain);
    xml.setAttribute ("masterGain", s.masterGain);
    xml.setAttribute ("inputMute", s.inputMute);
    xml.setAttribute ("backingMute", s.backingMute);
    xml.setAttribute ("synthGain", s.synthGain);
    xml.setAttribute ("synthMute", s.synthMute);
    xml.setAttribute ("loopSettings", s.loopSettings);
    xml.setAttribute ("trackMix", s.trackMix);
    xml.setAttribute ("youtubeId", s.youtubeId);
    xml.setAttribute ("videoOffset", s.videoOffset);
    xml.setAttribute ("videoSync", s.videoSync);

    if (s.scoreData.getSize() > 0)
        xml.createNewChildElement ("Score")->addTextElement (s.scoreData.toBase64Encoding());

    copyXmlToBinary (xml, destData);
}

void OverwoundProcessor::setStateInformation (const void* data, int sizeInBytes)
{
    const auto xml = getXmlFromBinary (data, sizeInBytes);

    if (xml == nullptr || ! xml->hasTagName (StorageNames::stateTag))
        return;

    Session s;
    s.scoreName = xml->getStringAttribute ("scoreName");
    s.startBar = xml->getIntAttribute ("startBar", 1);
    s.trackIndex = xml->getIntAttribute ("trackIndex", 0);
    s.zoom = xml->getDoubleAttribute ("zoom", 1.0);
    s.staveProfile = xml->getStringAttribute ("staveProfile", "default");
    s.loopFromBar = xml->getIntAttribute ("loopFromBar", 0);
    s.loopToBar = xml->getIntAttribute ("loopToBar", 0);
    s.loopEnabled = xml->getBoolAttribute ("loopEnabled", true);
    s.mode = xml->getStringAttribute ("mode", "host");
    s.backingTrackPath = xml->getStringAttribute ("backingTrack");
    s.audioOffset = xml->getDoubleAttribute ("audioOffset", 0.0);
    s.speed = juce::jlimit (PracticePlayer::minSpeed, PracticePlayer::maxSpeed, xml->getDoubleAttribute ("speed", 1.0));
    s.volume = juce::jlimit (0.0, 2.0, xml->getDoubleAttribute ("volume", 1.0));
    s.inputGain = juce::jlimit (0.0, 2.0, xml->getDoubleAttribute ("inputGain", 1.0));
    s.masterGain = juce::jlimit (0.0, 2.0, xml->getDoubleAttribute ("masterGain", 1.0));
    s.inputMute = xml->getBoolAttribute ("inputMute", false);
    s.backingMute = xml->getBoolAttribute ("backingMute", false);
    s.synthGain = juce::jlimit (0.0, 2.0, xml->getDoubleAttribute ("synthGain", 1.0));
    s.synthMute = xml->getBoolAttribute ("synthMute", false);
    s.loopSettings = xml->getStringAttribute ("loopSettings");
    s.trackMix = xml->getStringAttribute ("trackMix");
    s.youtubeId = xml->getStringAttribute ("youtubeId");
    s.videoOffset = xml->getDoubleAttribute ("videoOffset", 0.0);
    s.videoSync = xml->getStringAttribute ("videoSync");

    practice.stop();
    practice.setSpeed (s.speed);
    practice.setScoreOffset (s.audioOffset);
    applyMix (s);

    if (const juce::File backing (s.backingTrackPath); s.backingTrackPath.isNotEmpty() && backing.existsAsFile())
    {
        juce::String error;
        if (! practice.loadBackingTrack (backing, error))
            practice.clearBackingTrack();
    }
    else
    {
        practice.clearBackingTrack();
    }

    if (auto* score = xml->getChildByName ("Score"))
        s.scoreData.fromBase64Encoding (score->getAllSubText());

    {
        const juce::ScopedLock sl (sessionLock);
        session = std::move (s);
    }

    ++sessionGeneration;
}

//==============================================================================
juce::AudioProcessorEditor* OverwoundProcessor::createEditor()
{
    return new OverwoundEditor (*this);
}
