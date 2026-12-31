#pragma once
#include <juce_audio_basics/juce_audio_basics.h>

// Single producer on the audio callback, single consumer on the UI timer.
// Keep allocations, IPC and file I/O off the audio thread.
class TakeAudio
{
public:
    void setEnabled (bool on)
    {
        enabled.store (false);
        fifo.finishedRead (fifo.getNumReady());
        overflow.store (false);
        enabled.store (on);
    }

    void push (const juce::AudioBuffer<float>& buffer) noexcept
    {
        if (! enabled.load() || buffer.getNumChannels() == 0) return;
        const auto count = buffer.getNumSamples();
        const auto block = fifo.write (count);
        if (block.blockSize1 + block.blockSize2 != count) overflow.store (true);
        int sample = 0;
        block.forEach ([&] (int index)
        {
            for (int ch = 0; ch < 2; ++ch)
            {
                const auto v = buffer.getSample (juce::jmin (ch, buffer.getNumChannels() - 1), sample);
                pcm[(size_t) index * 2 + (size_t) ch] = (juce::int16) juce::roundToInt (
                    juce::jlimit (-32768.0f, 32767.0f, v * 32768.0f));
            }
            ++sample;
        });
    }

    juce::var drain (double rate)
    {
        if (! enabled.load() || rate <= 0 || fifo.getNumReady() == 0) return {};
        const auto block = fifo.read (fifo.getNumReady());
        juce::MemoryOutputStream bytes;
        for (const auto& [start, count] : { std::pair { block.startIndex1, block.blockSize1 },
                                           std::pair { block.startIndex2, block.blockSize2 } })
            bytes.write (pcm.data() + (size_t) start * 2, (size_t) count * 4);
        auto* obj = new juce::DynamicObject();
        obj->setProperty ("rate", rate);
        obj->setProperty ("data", juce::Base64::toBase64 (bytes.getData(), bytes.getDataSize()));
        obj->setProperty ("overflow", overflow.exchange (false));
        return juce::var (obj);
    }

private:
    static constexpr int capacity = 32768;
    juce::AbstractFifo fifo { capacity };
    std::array<juce::int16, 2 * capacity> pcm {};
    std::atomic<bool> enabled { false }, overflow { false };
};
