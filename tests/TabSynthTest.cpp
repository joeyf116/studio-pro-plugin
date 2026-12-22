// Offline regression test. Link with TabSynth, the embedded sound bank and JUCE.
#include "TabSynth.h"
#include <juce_audio_formats/juce_audio_formats.h>
#include <iostream>
#include <stdexcept>

using Midi = juce::MidiMessage;

static juce::AudioBuffer<float> render (bool low, bool high, bool keyed, float room)
{
    juce::MidiMessageSequence seq;
    seq.addEvent (Midi::programChange (1, 25));
    for (int key : { 52, 64 })
    {
        if (key == 52 ? ! low : ! high) continue;
        seq.addEvent (Midi::noteOn (1, key, 0.8f));
        seq.addEvent (Midi::noteOff (1, key), 720);
    }
    if (high)
    {
        if (keyed) seq.addEvent (Midi::controllerEvent (1, 119, 64), 240);
        seq.addEvent (Midi::pitchWheel (1, 12288), 240);
    }
    else
    {
        // Keep the synth envelope block boundaries identical in the isolated take.
        seq.addEvent (Midi::pitchWheel (1, 8192), 240);
    }
    juce::MidiFile midi;
    midi.setTicksPerQuarterNote (480);
    midi.addTrack (seq);
    juce::MemoryOutputStream stream;
    midi.writeTo (stream);
    auto synth = std::make_unique<TabSynth>();
    synth->setRoom (room);
    synth->prepare (48000, 512);
    juce::String error;
    if (! synth->loadMidi (stream.getData(), stream.getDataSize(), error, true))
        throw std::runtime_error (error.toStdString());
    juce::AudioBuffer<float> output (2, 48000);
    output.clear();
    synth->render (output, 0, 1);
    return output;
}

int main()
{
    auto bank = TabSynth::readBank (juce::File{});
    if (!bank) return 2;
    auto synth = std::make_unique<TabSynth>();
    synth->installBank (std::move (bank));
    const auto chord = render (true, true, true, 0);
    const auto global = render (true, true, false, 0);
    const auto wet = render (true, true, true, 0.18f);
    const auto low = render (true, false, false, 0);
    const auto high = render (false, true, true, 0);
    double isolation = 0, movement = 0, space = 0;
    for (int c = 0; c < 2; ++c)
        for (int i = 12000; i < 48000; ++i)
        {
            const auto sample = chord.getSample (c, i);
            isolation += std::abs (sample - low.getSample (c, i) - high.getSample (c, i));
            movement += std::abs (sample - global.getSample (c, i));
            space += std::abs (sample - wet.getSample (c, i));
        }
    std::cout << "Mean absolute error vs separate strings " << isolation / 72000
              << ", channel bend difference " << movement / 72000
              << ", room difference " << space / 72000 << '\n';
    return isolation < 0.01 && movement > 1 && space > 1 ? 0 : 1;
}
