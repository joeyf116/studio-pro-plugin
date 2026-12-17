#include "PluginProcessor.h"
#include "PluginEditor.h"

StudioProTabProcessor::StudioProTabProcessor()
    : AudioProcessor (BusesProperties()
                          .withInput  ("Input",  juce::AudioChannelSet::stereo(), true)
                          .withOutput ("Output", juce::AudioChannelSet::stereo(), true))
{
}

bool StudioProTabProcessor::isBusesLayoutSupported (const BusesLayout& layouts) const
{
    const auto out = layouts.getMainOutputChannelSet();

    if (out != juce::AudioChannelSet::mono() && out != juce::AudioChannelSet::stereo())
        return false;

    return layouts.getMainInputChannelSet() == out;
}

void StudioProTabProcessor::processBlock (juce::AudioBuffer<float>& buffer, juce::MidiBuffer&)
{
    juce::ScopedNoDenormals noDenormals;

    // Audio passes straight through; clear any extra outputs.
    for (auto ch = getTotalNumInputChannels(); ch < getTotalNumOutputChannels(); ++ch)
        buffer.clear (ch, 0, buffer.getNumSamples());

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
    transportValid = true;
}

StudioProTabProcessor::Transport StudioProTabProcessor::getTransport() const
{
    Transport t;
    t.ppq = ppq.load();
    t.bpm = bpm.load();
    t.timeSigNumerator = timeSigNumerator.load();
    t.timeSigDenominator = timeSigDenominator.load();
    t.isPlaying = isPlaying.load();
    t.isValid = transportValid.load();
    return t;
}

//==============================================================================
StudioProTabProcessor::Session StudioProTabProcessor::getSession() const
{
    const juce::ScopedLock sl (sessionLock);
    return session;
}

void StudioProTabProcessor::setScore (juce::MemoryBlock data, const juce::String& name)
{
    const juce::ScopedLock sl (sessionLock);
    session.scoreData = std::move (data);
    session.scoreName = name;
    session.trackIndex = 0;
}

void StudioProTabProcessor::setViewSettings (int startBar, int trackIndex, double zoom, const juce::String& staveProfile)
{
    const juce::ScopedLock sl (sessionLock);
    session.startBar = juce::jlimit (-999, 9999, startBar);
    session.trackIndex = juce::jmax (0, trackIndex);
    session.zoom = juce::jlimit (0.25, 4.0, zoom);
    session.staveProfile = staveProfile.isNotEmpty() ? staveProfile : juce::String ("default");
}

//==============================================================================
void StudioProTabProcessor::getStateInformation (juce::MemoryBlock& destData)
{
    const auto s = getSession();

    juce::XmlElement xml ("StudioProTab");
    xml.setAttribute ("version", 1);
    xml.setAttribute ("scoreName", s.scoreName);
    xml.setAttribute ("startBar", s.startBar);
    xml.setAttribute ("trackIndex", s.trackIndex);
    xml.setAttribute ("zoom", s.zoom);
    xml.setAttribute ("staveProfile", s.staveProfile);

    if (s.scoreData.getSize() > 0)
        xml.createNewChildElement ("Score")->addTextElement (s.scoreData.toBase64Encoding());

    copyXmlToBinary (xml, destData);
}

void StudioProTabProcessor::setStateInformation (const void* data, int sizeInBytes)
{
    const auto xml = getXmlFromBinary (data, sizeInBytes);

    if (xml == nullptr || ! xml->hasTagName ("StudioProTab"))
        return;

    Session s;
    s.scoreName = xml->getStringAttribute ("scoreName");
    s.startBar = xml->getIntAttribute ("startBar", 1);
    s.trackIndex = xml->getIntAttribute ("trackIndex", 0);
    s.zoom = xml->getDoubleAttribute ("zoom", 1.0);
    s.staveProfile = xml->getStringAttribute ("staveProfile", "default");

    if (auto* score = xml->getChildByName ("Score"))
        s.scoreData.fromBase64Encoding (score->getAllSubText());

    {
        const juce::ScopedLock sl (sessionLock);
        session = std::move (s);
    }

    ++sessionGeneration;
}

//==============================================================================
juce::AudioProcessorEditor* StudioProTabProcessor::createEditor()
{
    return new StudioProTabEditor (*this);
}

juce::AudioProcessor* JUCE_CALLTYPE createPluginFilter()
{
    return new StudioProTabProcessor();
}
