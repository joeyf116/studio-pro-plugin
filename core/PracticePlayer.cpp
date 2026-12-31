#include "PracticePlayer.h"
#include "BackingSync.h"
#include <thread>

namespace
{
    // Generous scratch size: covers a seek pre-roll plus a block at the fastest rate.
    constexpr int scratchSamples = 1 << 17;
}

PracticePlayer::PracticePlayer()
{
    formatManager.registerBasicFormats();

    for (auto& v : inputScratch)  v.resize (scratchSamples);
    for (auto& v : outputScratch) v.resize (scratchSamples);
}

//==============================================================================
void PracticePlayer::prepare (double sampleRate, int maximumBlockSize)
{
    const juce::SpinLock::ScopedLockType sl (trackLock);

    hostSampleRate = sampleRate > 0 ? sampleRate : 44100.0;
    deviceRate = hostSampleRate;
    maxBlockSize = juce::jmax (1, maximumBlockSize);

    for (auto& v : outputScratch)
        if ((int) v.size() < maxBlockSize)
            v.resize ((size_t) maxBlockSize);

    if (track != nullptr)
        configureStretch (*track);

    needsSeek = true;
    synth.prepare (hostSampleRate, maxBlockSize);
    for (int accent = 0; accent < 2; ++accent)
    {
        auto& sound = pulses[accent];
        sound.resize ((size_t) (0.035 * hostSampleRate));
        for (size_t i = 0; i < sound.size(); ++i)
        {
            const auto t = (double) i / hostSampleRate;
            const auto frequency = accent ? 1560.0 : 1040.0;
            sound[i] = (float) (0.55 * std::sin (juce::MathConstants<double>::twoPi * frequency * t)
                                      * std::exp (-180.0 * t));
        }
    }
    pulseIndex = -1;
}

void PracticePlayer::configureStretch (const Track& t)
{
    stretch.presetDefault (2, (float) t.sampleRate);
    // The stretcher keeps pitch in samples; correct for file vs. host sample rate.
    stretch.setTransposeFactor ((float) (t.sampleRate / hostSampleRate));
    stretch.reset();
}

void PracticePlayer::fillInput (const Track& t, double startSample, int numSamples)
{
    const auto total = t.audio.getNumSamples();
    const auto first = (int) std::floor (startSample);
    const auto srcChannels = t.audio.getNumChannels();

    for (int ch = 0; ch < 2; ++ch)
    {
        auto* dest = inputScratch[(size_t) ch].data();
        const auto* src = t.audio.getReadPointer (juce::jmin (ch, srcChannels - 1));

        for (int i = 0; i < numSamples; ++i)
        {
            const auto idx = first + i;
            dest[i] = (idx >= 0 && idx < total) ? src[idx] : 0.0f;
        }
    }
}

void PracticePlayer::setBeatGrid (std::vector<Beat> beats)
{
    const juce::SpinLock::ScopedLockType lock (beatLock);
    beatGrid.swap (beats);
}

void PracticePlayer::setRhythm (bool enabled, float gain, int bars)
{
    clickEnabled = enabled;
    clickGain = juce::jlimit (0.0f, 1.0f, gain);
    countBars = juce::jlimit (0, 2, bars);
}

void PracticePlayer::mixClick (juce::AudioBuffer<float>& buffer, int start, int end)
{
    if (pulseIndex < 0 || end <= start) return;
    const auto& sound = pulses[pulse];
    const auto n = juce::jmin (end - start, (int) sound.size() - pulseIndex);
    if (n > 0)
        for (int ch = 0; ch < buffer.getNumChannels(); ++ch)
            buffer.addFrom (ch, start, sound.data() + pulseIndex, n, clickGain.load());
    pulseIndex += n;
    if (pulseIndex >= (int) sound.size()) pulseIndex = -1;
}

void PracticePlayer::renderClicks (juce::AudioBuffer<float>& buffer, double scoreTime, double step)
{
    if (! clickEnabled.load())
    {
        pulseIndex = -1;
        return;
    }
    const juce::SpinLock::ScopedTryLockType lock (beatLock);
    if (! lock.isLocked()) return;
    const auto length = buffer.getNumSamples();
    const auto end = scoreTime + length * step;
    auto it = std::lower_bound (beatGrid.begin(), beatGrid.end(), scoreTime,
                                [] (const Beat& b, double t) { return b.time < t; });
    int start = 0;
    for (; it != beatGrid.end() && it->time < end; ++it)
    {
        const auto at = juce::jlimit (0, length - 1, (int) std::round ((it->time - scoreTime) / step));
        mixClick (buffer, start, at);
        pulse = it->meter > 0 ? 1 : 0;
        pulseIndex = 0;
        start = at;
    }
    mixClick (buffer, start, length);
}

// Return the number of leading samples occupied by count-in. Live input keeps flowing.
int PracticePlayer::renderCountIn (juce::AudioBuffer<float>& buffer, double scoreTime, double step)
{
    if (requestCount.exchange (false) && countBars.load() > 0)
    {
        const juce::SpinLock::ScopedTryLockType lock (beatLock);
        if (lock.isLocked() && ! beatGrid.empty())
        {
            auto it = std::upper_bound (beatGrid.begin(), beatGrid.end(), scoreTime,
                                        [] (double t, const Beat& b) { return t < b.time; });
            if (it != beatGrid.begin()) --it;
            beatSeconds = it->duration;
            countMeter = std::abs (it->meter);
            countLeft = countBars.load() * countMeter;
            untilBeat = 0;
        }
    }
    if (countBars.load() == 0) countLeft = 0;
    constexpr double epsilon = 1.0e-9;
    int start = 0;
    while (countLeft > 0 && start < buffer.getNumSamples())
    {
        if (untilBeat <= epsilon)
        {
            pulse = countLeft % countMeter == 0 ? 1 : 0;
            pulseIndex = 0;
            untilBeat += beatSeconds;
        }
        const auto samples = juce::jmin (buffer.getNumSamples() - start, (int) std::ceil ((untilBeat - epsilon) / step));
        mixClick (buffer, start, start + samples);
        untilBeat -= samples * step;
        start += samples;
        if (untilBeat <= epsilon) --countLeft;
    }
    countRemaining = countLeft;
    return start;
}

void PracticePlayer::attachLoop (LoopRun* next)
{
    // Only the message thread waits for a block in flight. The audio thread
    // never takes ownership, allocates a clip, or waits for the editor.
    run.store (nullptr);
    while (readers.load() != 0) std::this_thread::yield();
    stop();
    if (next)
    {
        pendingSeek = -1;
        needsSeek = true;
        if (!next->freeMode)
            position = next->start + (next->preRoll ? (double) next->clock * next->speed / next->rate : 0);
        run.store (next);
    }
}

void PracticePlayer::processLoop (LoopRun& loop, juce::AudioBuffer<float>& buffer)
{
    if (std::abs (hostSampleRate-loop.rate) > .1) loop.finished = true;
    if (loop.finished.load()) { playing = false; return; }
    playing = true;
    int offset = 0;
    while (offset < buffer.getNumSamples() && !loop.finished.load())
    {
        const bool before = loop.clock < 0;
        const int frame = before ? (int) loop.clock : (int) (loop.clock % loop.length);
        const int frames = std::min (buffer.getNumSamples()-offset, before ? -frame : loop.length-frame);
        const bool draining = loop.stopAfter && loop.target >= 0 && loop.clock >= loop.punch+loop.length;
        const bool count = before || (loop.target >= 0 && loop.punch > loop.clock
                                      && loop.punch-loop.clock <= loop.countFrames);
        auto* left = buffer.getWritePointer (0, offset);
        auto* right = buffer.getWritePointer (buffer.getNumChannels()-1, offset);
        loop.process (left, right, frames, clickGain.load());
        if (!loop.freeMode && (!before || loop.preRoll) && !draining)
        {
            juce::AudioBuffer<float> part (buffer.getArrayOfWritePointers(), buffer.getNumChannels(), offset, frames);
            if (frame == 0) needsSeek = true;
            processSong (part, loop.start + frame*loop.speed/loop.rate, loop.speed, !count);
        }
        offset += frames;
        if (!loop.freeMode)
            position = loop.start + (loop.clock < 0 && loop.preRoll ? (double) loop.clock : loop.cursor.load())
                                  *loop.speed/loop.rate;
    }
    playing = !loop.finished.load();
}

void PracticePlayer::process (juce::AudioBuffer<float>& buffer)
{
    ++readers;
    auto* active = run.load();
    if (active) processLoop (*active, buffer);
    --readers;
    if (active) return;
    const auto seekTo = pendingSeek.exchange (-1.0);
    if (seekTo >= 0.0)
    {
        position = seekTo;
        needsSeek = true;
        countLeft = 0;
        restSamples = 0;
        pulseIndex = -1;
    }
    if (! playing.load())
    {
        restSamples = 0;
        resting = false;
        countLeft = countRemaining = 0;
        pulseIndex = -1;
        const auto at = position.load() - scoreOffset.load();
        synth.render (buffer, at, at);
        metronome.render (buffer.getArrayOfWritePointers(), buffer.getNumChannels(), buffer.getNumSamples(), hostSampleRate);
        return;
    }

    const auto currentSpeed = juce::jlimit (minSpeed, maxSpeed, speed.load());
    const auto step = currentSpeed / hostSampleRate;
    const auto ls = loopStart.load(), le = loopEnd.load();
    const bool looping = loopEnabled.load() && le - ls >= 0.01;
    auto pos = position.load();
    if (looping && (pos >= le || pos < ls - 0.5))
    {
        pos = ls;
        needsSeek = true;
    }
    if (! looping || loopRest.load() <= 0) restSamples = 0;
    int start = renderCountIn (buffer, pos - scoreOffset.load(), step);
    while (start < buffer.getNumSamples())
    {
        const int available = buffer.getNumSamples() - start;
        if (restSamples > 0)
        {
            const int silent = juce::jmin (available, restSamples);
            restSamples -= silent;
            start += silent;
            continue; // the incoming guitar passes through during the rest
        }
        int frames = available;
        const bool reachesEnd = looping && pos + available * step >= le - 1.0e-9;
        if (reachesEnd)
            frames = juce::jlimit (1, available, (int) std::ceil ((le - pos - 1.0e-9) / step));

        // Non-owning mono/stereo view, including blocks that straddle a loop or the count-in.
        juce::AudioBuffer<float> section (buffer.getArrayOfWritePointers(), buffer.getNumChannels(), start, frames);
        processSong (section, pos, currentSpeed);
        start += frames;
        pos += frames * step;
        if (reachesEnd)
        {
            pos = ls;
            needsSeek = true;
            pulseIndex = -1;
            restSamples = (int) std::round (loopRest.load() * hostSampleRate);
            ++loopCount;
        }
    }
    restLeft = restSamples / hostSampleRate;
    resting = restSamples > 0;
    position = pos;
}

void PracticePlayer::processSong (juce::AudioBuffer<float>& buffer, double pos, double currentSpeed, bool clicks)
{
    const auto numSamples = buffer.getNumSamples();
    const juce::SpinLock::ScopedTryLockType sl (trackLock);

    if (sl.isLocked() && track != nullptr)
    {
        const auto& t = *track;
        const auto rate = currentSpeed * t.sampleRate / hostSampleRate;   // source samples per output sample
        const auto outCount = juce::jmin (numSamples, (int) outputScratch[0].size());

        // At native rate preserve the original transients and stereo phase.
        // Round the absolute position so floating-point drift cannot repeat a sample.
        const bool direct = juce::exactlyEqual (currentSpeed, 1.0)
                         && juce::exactlyEqual (t.sampleRate, hostSampleRate) && outCount <= scratchSamples;
        if (direct)
        {
            fillInput (t, std::round (pos * t.sampleRate), outCount);
            needsSeek = true; // resynchronise when returning to stretched playback
        }
        else
        {
            if (needsSeek)
            {
                const auto start = pos * t.sampleRate;
                const auto seekLength = juce::jlimit (0, scratchSamples, stretch.outputSeekLength ((float) rate));
                fillInput (t, start, seekLength);
                float* in[2] = { inputScratch[0].data(), inputScratch[1].data() };
                stretch.outputSeek (in, seekLength);
                readPosition = start + seekLength;
                inputCarry = 0.0;
                needsSeek = false;
            }

            const auto exactIn = outCount * rate + inputCarry;
            const auto inCount = juce::jlimit (0, scratchSamples, (int) std::floor (exactIn));
            inputCarry = exactIn - inCount;

            fillInput (t, readPosition, inCount);
            readPosition += inCount;

            float* in[2]  = { inputScratch[0].data(),  inputScratch[1].data() };
            float* out[2] = { outputScratch[0].data(), outputScratch[1].data() };
            stretch.process (in, inCount, out, outCount);
        }

        const auto gain = volume.load();
        float energy = 0;

        for (int ch = 0; ch < buffer.getNumChannels(); ++ch)
        {
            const auto* source = (direct ? inputScratch : outputScratch)[(size_t) juce::jmin (ch, 1)].data();
            if (outCount > 0)
            {
                const auto range = juce::FloatVectorOperations::findMinAndMax (source, outCount);
                backingPeak.push (gain * juce::jmax (std::abs (range.getStart()), std::abs (range.getEnd())));
                for (int i = 0; i < outCount; ++i) energy += source[i] * source[i];
            }
            if (! juce::exactlyEqual (currentVolume, gain) && gain > 0 && currentVolume > 0)
                buffer.addFromWithRamp (ch, 0, source, outCount, currentVolume, gain);
            else
                buffer.addFrom (ch, 0, source, outCount, gain);
        }
        backingRms.add (energy * gain * gain / (float) juce::jmax (1, buffer.getNumChannels()), outCount);
        currentVolume = gain;

        if (pos >= duration.load() + 0.5 && ! synth.hasSong())
            playing = false;   // ran off the end of the backing track
    }

    const auto next = pos + numSamples * currentSpeed / hostSampleRate;
    const auto offset = scoreOffset.load();
    synth.render (buffer, pos - offset, next - offset);
    if (clicks) renderClicks (buffer, pos - offset, currentSpeed / hostSampleRate);

    // Without a backing track, stop a moment after the last note of the tab.
    if (synth.hasSong() && next - offset > synth.getLength() + 2.0
        && next >= duration.load() + 0.5 && ! loopEnabled.load())
    {
        playing = false;
        synth.allNotesOff();
    }
}

//==============================================================================
bool PracticePlayer::loadBackingTrack (const juce::File& file, juce::String& error)
{
    std::unique_ptr<juce::AudioFormatReader> reader (formatManager.createReaderFor (file));

    if (reader == nullptr)
    {
        error = "Unsupported or unreadable audio file: " + file.getFileName();
        return false;
    }

    if (reader->lengthInSamples <= 0 || reader->lengthInSamples > (juce::int64) std::numeric_limits<int>::max())
    {
        error = "Audio file is empty or too long: " + file.getFileName();
        return false;
    }

    auto newTrack = std::make_shared<Track>();
    newTrack->sampleRate = reader->sampleRate > 0 ? reader->sampleRate : 44100.0;

    const auto channels = (int) juce::jlimit (1u, 2u, reader->numChannels);
    newTrack->audio.setSize (channels, (int) reader->lengthInSamples);
    if (! reader->read (&newTrack->audio, 0, (int) reader->lengthInSamples, 0, true, channels > 1))
    {
        error = "Could not decode audio: " + file.getFileName();
        return false;
    }

    duration = newTrack->audio.getNumSamples() / newTrack->sampleRate;

    {
        const juce::SpinLock::ScopedLockType sl (trackLock);
        configureStretch (*newTrack);
        std::swap (track, newTrack);
        needsSeek = true;
    }

    return true;   // an in-flight analysis can finish reading the previous track
}

std::future<std::optional<double>> PracticePlayer::analyseBacking (double centre)
{
    std::shared_ptr<const Track> snapshot;
    {
        const juce::SpinLock::ScopedLockType sl (trackLock);
        snapshot = track;
    }
    return std::async (std::launch::async, [snapshot, centre, notes = synth.noteOnsets()] () -> std::optional<double>
    {
        if (! snapshot) return {};
        const auto& buffer = snapshot->audio;
        return BackingSync::estimate (buffer.getArrayOfReadPointers(), buffer.getNumChannels(),
                                      buffer.getNumSamples(), snapshot->sampleRate, notes, centre);
    });
}

void PracticePlayer::clearBackingTrack()
{
    std::shared_ptr<Track> old;

    {
        const juce::SpinLock::ScopedLockType sl (trackLock);
        std::swap (track, old);
    }

    duration = 0.0;
}

void PracticePlayer::play()
{
    metronome.stop();
    if (! playing.load()) pendingSeek = position.load();
    requestCount = countBars.load() > 0;
    playing = true;
}

void PracticePlayer::stop()
{
    playing = false;
    requestCount = false;
    countRemaining = 0;
    synth.allNotesOff();
}

void PracticePlayer::seek (double seconds)
{
    pendingSeek = juce::jmax (0.0, seconds);

    if (! playing.load())
        position = juce::jmax (0.0, seconds);
}

void PracticePlayer::setSpeed (double ratio)
{
    speed = juce::jlimit (minSpeed, maxSpeed, ratio);
}

void PracticePlayer::setLoop (bool enabled, double startSeconds, double endSeconds, double restSeconds)
{
    loopRest = juce::jlimit (0.0, 10.0, restSeconds);
    loopStart = juce::jmax (0.0, startSeconds);
    loopEnd = juce::jmax (0.0, endSeconds);
    loopEnabled = enabled && endSeconds > startSeconds;
}

void PracticePlayer::setVolume (float gain)
{
    volume = juce::jlimit (0.0f, 2.0f, gain);
}

PracticePlayer::State PracticePlayer::getState() const
{
    State s;
    s.position = position.load();
    s.speed = speed.load();
    s.duration = duration.load();
    s.isPlaying = playing.load();
    s.countRemaining = countRemaining.load();
    s.loopCount = loopCount.load();
    s.resting = resting.load();
    s.restSeconds = restLeft.load();
    s.hasTrack = s.duration > 0.0;
    return s;
}
