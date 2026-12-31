// Offline regression. Link the standalone processor, editor, player and JUCE modules.
// Optionally supply a stereo 48 kHz backing WAV to test sample-exact playback.
#include "PluginProcessor.h"
#include <iostream>

int main (int argc, char** argv)
{
    juce::ScopedJuceInitialiser_GUI init;
    auto p = std::make_unique<OverwoundProcessor>();
    p->setRunningInApp (true);
    p->prepareToPlay (48000, 313);
    p->limitPeaks = true;
    p->takeAudio.setEnabled (true);
    juce::MidiBuffer midi;
    juce::AudioBuffer<float> block (2, 313);
    for (int n = 0; n < 4; ++n)
    {
        for (int i = 0; i < 313; ++i)
        {
            block.setSample (0, i, 2.f);
            block.setSample (1, i, -1.f);
        }
        p->processBlock (block, midi);
        if (std::abs (block.getSample (0, 0) - .84f) > .00001f ||
            std::abs (block.getSample (1, 0) + .42f) > .00001f) return 1;
        const auto packet = p->takeAudio.drain (48000);
        juce::MemoryOutputStream bytes;
        if (! juce::Base64::convertFromBase64 (bytes, packet.getProperty ("data", "").toString())
            || bytes.getDataSize() != 313 * 4) return 2;
        const auto* pcm = static_cast<const juce::int16*> (bytes.getData());
        for (int i = 0; i < 626; ++i)
            if (std::abs (pcm[i] / 32768.f - block.getSample (i % 2, i / 2)) > .5f / 32768) return 3;
    }
    const auto levels = p->takePeakLevels();
    if (std::abs (levels.guitarRms - std::sqrt (2.5f)) > .00001f || levels.beforeLimiter != 2
        || levels.output > .84001f || p->takePeakLevels().guitarRms != 0) return 4;
    std::cout << "Stereo limiter, RMS and post-master recording parity passed\n";
    if (argc < 2) return 0;
    p->takeAudio.setEnabled (false);
    p->limitPeaks = false;
    auto& player = p->getPracticePlayer();
    juce::File file = juce::File::getCurrentWorkingDirectory().getChildFile (argv[1]);
    juce::AudioFormatManager formats;
    formats.registerBasicFormats();
    juce::String error;
    std::unique_ptr<juce::AudioFormatReader> reader (formats.createReaderFor (file));
    if (!reader || reader->sampleRate != 48000 || reader->numChannels != 2 ||
        !player.loadBackingTrack (file, error)) return 5;
    player.setVolume (1);
    player.play();
    juce::AudioBuffer<float> reference (2, 313);
    for (int start : { 0, 3719200, 4743200 })
    {
        if (start + 96000 > reader->lengthInSamples) continue;
        player.seek (start / 48000.0);
        for (int i = 0; i < 300; ++i)
        {
            block.clear();
            p->processBlock (block, midi);
            if (!reader->read (&reference, 0, 313, start + 313 * i, true, true)) return 6;
            for (int ch = 0; ch < 2; ++ch)
                for (int j = 0; j < 313; ++j)
                    if (block.getSample (ch,j) != reference.getSample (ch,j)) return 7;
        }
        std::cout << "Exact stereo playback at sample " << start << "\n";
        player.setSpeed (.75);
        for (int i = 0; i < 40; ++i) { block.clear(); p->processBlock (block, midi); }
        player.setSpeed (1);
    }
    return p->takePeakLevels().backingRms > 0 ? 0 : 8;
}
