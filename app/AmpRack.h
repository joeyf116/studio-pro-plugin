#pragma once
#include "AmpSchedule.h"
#include <juce_audio_processors/juce_audio_processors.h>

// The armed rack takes the place of the editable amp in the standalone graph.
// Its instances and schedule are immutable for the lifetime of the graph node.
class AmpRack final : public juce::AudioProcessor
{
public:
    using Instance = std::unique_ptr<juce::AudioPluginInstance>;
    explicit AmpRack (std::function<double()> getPosition)
        : AudioProcessor (BusesProperties().withInput ("Guitar", juce::AudioChannelSet::stereo(), true)
                                           .withOutput ("Amp", juce::AudioChannelSet::stereo(), true)),
          position (std::move (getPosition)) {}

    ~AmpRack() override { releaseResources(); }

    // Some amp plug-ins start asynchronous work on state restore. Prepare each
    // instance immediately, before the next plug-in can dispatch messages.
    void add (Instance amp, double rate, int block)
    {
        amp->setRateAndBufferSizeDetails (rate, block);
        amp->prepareToPlay (rate, block);
        // Flush the initial VST3 parameter queue while the instance is isolated.
        juce::AudioBuffer<float> silence (2, block);
        juce::MidiBuffer empty;
        for (int i = 0; i < 4; ++i)
        {
            silence.clear();
            empty.clear();
            amp->processBlock (silence, empty);
        }
        setLatencySamples (std::max (getLatencySamples(), amp->getLatencySamples()));
        voices.emplace_back (std::move (amp));
        preparedRate = rate;
        preparedBlock = block;
    }
    AmpSchedule schedule;

    void prepareToPlay (double rate, int block) override
    {
        if (rate != preparedRate || block != preparedBlock) releaseResources();
        scratch.setSize (2, block);
        work.setSize (2, block);
        fadeSamples = juce::jmax (1, juce::roundToInt (rate * 0.008));
        drainSamples = juce::roundToInt (rate * 2);
        const auto initial = schedule.at (position());
        int index = 0;
        for (auto& voice : voices)
        {
            voice.gain = index++ == initial ? 1.0f : 0.0f;
            // Let inactive plug-ins initialise on silent input before their first cue.
            voice.tail = juce::roundToInt (rate * 0.5);
            if (preparedBlock == 0)
            {
                voice.amp->setRateAndBufferSizeDetails (rate, block);
                voice.amp->prepareToPlay (rate, block);
            }
        }
        preparedRate = rate;
        preparedBlock = block;
    }
    void releaseResources() override
    {
        if (preparedBlock == 0) return;
        for (auto& voice : voices) voice.amp->releaseResources();
        preparedBlock = 0;
    }

    void processBlock (juce::AudioBuffer<float>& audio, juce::MidiBuffer&) override
    {
        const int selected = schedule.at (position());
        const int n = audio.getNumSamples();
        if (n > scratch.getNumSamples() || selected < 0) { audio.clear(); return; }
        // Mix directly into the graph buffer. Preserve dry input for both sides
        // of the crossfade and drain delayed effects after switching away.
        auto* left = audio.getWritePointer (0);
        auto* right = audio.getWritePointer (1);
        scratch.clear();
        auto* sumL = scratch.getWritePointer (0);
        auto* sumR = scratch.getWritePointer (1);
        int index = 0;
        for (auto& v : voices)
        {
            const bool active = index++ == selected;
            const bool audible = active || v.gain > 0;
            if (! audible && v.tail <= 0) continue;
            juce::AudioBuffer<float> block (work.getArrayOfWritePointers(), 2, n);
            if (audible)
            {
                block.copyFrom (0, 0, left, n);
                if (v.amp->getTotalNumInputChannels() > 1) block.copyFrom (1, 0, right, n);
                else block.clear (1, 0, n);
                v.tail = drainSamples;
            }
            else
            {
                block.clear();
                v.tail -= n;
            }
            midi.clear();
            v.amp->processBlock (block, midi);
            if (! audible) continue;
            const auto* l = block.getReadPointer (0);
            const auto* r = block.getReadPointer (v.amp->getTotalNumOutputChannels() - 1);
            const auto delta = (active ? 1.0f : -1.0f) / (float) fadeSamples;
            for (int i = 0; i < n; ++i)
            {
                v.gain = juce::jlimit (0.0f, 1.0f, v.gain + delta);
                sumL[i] += l[i] * v.gain;
                sumR[i] += r[i] * v.gain;
            }
        }
        audio.copyFrom (0, 0, sumL, n);
        audio.copyFrom (1, 0, sumR, n);
    }
    using AudioProcessor::processBlock;
    const juce::String getName() const override { return "Amp cues"; }
    bool acceptsMidi() const override { return false; }
    bool producesMidi() const override { return false; }
    double getTailLengthSeconds() const override { return 2; }
    bool hasEditor() const override { return false; }
    juce::AudioProcessorEditor* createEditor() override { return nullptr; }
    int getNumPrograms() override { return 1; }
    int getCurrentProgram() override { return 0; }
    void setCurrentProgram (int) override {}
    const juce::String getProgramName (int) override { return {}; }
    void changeProgramName (int, const juce::String&) override {}
    void getStateInformation (juce::MemoryBlock&) override {}
    void setStateInformation (const void*, int) override {}

private:
    struct Voice
    {
        explicit Voice (Instance a) : amp (std::move (a)) {}
        Instance amp;
        float gain = 0;
        int tail = 0;
    };
    std::vector<Voice> voices;
    std::function<double()> position;
    juce::AudioBuffer<float> scratch, work;
    juce::MidiBuffer midi;
    double preparedRate = 0;
    int preparedBlock = 0;
    int fadeSamples = 1, drainSamples = 0;
};
