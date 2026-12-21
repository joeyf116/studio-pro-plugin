// Offline JUCE smoke test. Link against the same PracticePlayer, TabSynth, embedded assets
// and JUCE modules as StudioProTab Practice. No audio device or webview is required.
#include "PracticePlayer.h"
#include <cmath>
#include <iostream>
#include <stdexcept>

namespace
{
    constexpr int rate = 48000;
    constexpr int blockSize = 313;  // beats and loop boundaries land inside blocks

    void check (bool passed, const char* message)
    {
        if (! passed) throw std::runtime_error (message);
    }

    std::vector<float> render (PracticePlayer& player, int samples)
    {
        std::vector<float> output ((size_t) samples);
        juce::AudioBuffer<float> block (2, blockSize);
        for (int start = 0; start < samples; start += blockSize)
        {
            const int count = std::min (blockSize, samples - start);
            block.setSize (2, count, false, false, true);
            block.clear();
            player.process (block);
            std::copy_n (block.getReadPointer (0), count, output.data() + start);
        }
        return output;
    }

    void checkPulses (const std::vector<float>& audio, std::initializer_list<int> expected)
    {
        std::vector<int> attacks;
        int previous = -rate;
        for (size_t i = 0; i < audio.size(); ++i)
            if (std::abs (audio[i]) > 0.005f)
            {
                if ((int) i - previous > 1000) attacks.push_back ((int) i);
                previous = (int) i;
            }
        check (attacks.size() == expected.size(), "Unexpected number of pulses");
        size_t i = 0;
        for (const auto sample : expected)
            check (std::abs (attacks[i++] - sample) <= 2, "Pulse not at expected sample");
    }
}

int main()
{
    try
    {
        auto player = std::make_unique<PracticePlayer>();
        player->prepare (rate, blockSize);
        player->setBeatGrid ({{ 0.0, 0.5, 4 }, { 0.5, 0.5, -4 }, { 1.0, 0.5, -4 }, { 1.5, 0.5, -4 },
                              { 2.0, 0.25, 3 }, { 2.25, 0.25, -3 }, { 2.5, 0.25, -3 }});
        player->setRhythm (true, 0.5f, 1);
        player->setLoop (true, 0, 2);
        player->play();
        checkPulses (render (*player, 2 * rate), { 0, 24000, 48000, 72000 });
        auto state = player->getState();
        check (state.countRemaining == 0 && state.position == 0 && state.loopCount == 0,
               "Count-in changed song position or loop count");
        checkPulses (render (*player, 2 * rate + 500), { 0, 24000, 48000, 72000, 96000 });
        state = player->getState();
        check (state.loopCount == 1 && std::abs (state.position - 500.0 / rate) < 1.0e-8,
               "Loop lost part of the crossing block");
        player->seek (2.0);
        render (*player, blockSize);
        check (player->getState().loopCount == 1, "Manual seek registered as a loop");

        player->stop();
        player->setLoop (false, 0, 0);
        player->setScoreOffset (0.125);
        player->seek (2.125);
        player->setSpeed (0.5);
        player->setRhythm (false, 0.5f, 1);
        player->play();
        checkPulses (render (*player, 2 * rate), { 0, 24000, 48000 });
        check (std::abs (player->getState().position - 2.375) < 1.0e-8,
               "Count-in ignored score offset, speed or meter");
        player->stop();
        player->setRhythm (true, 0.5f, 0);
        player->seek (0);
        player->play();
        checkPulses (render (*player, 2 * rate), { 12000, 60000 });
        player->stop();
        checkPulses (render (*player, blockSize), {});
        player->setSpeed (1);
        player->setScoreOffset (0);
        player->seek (0);
        player->setLoop (true, 0, 0.5, 0.25);
        player->play();
        checkPulses (render (*player, 30000), { 0 });
        check (player->getState().resting && player->getState().position == 0, "Rest advanced the cursor");
        checkPulses (render (*player, 7000), { 6000 });
        check (! player->getState().resting, "Rest did not end");
        std::cout << "Metronome, count-in, loop wrap, seek, tempo and offset checks passed.\n";
        return 0;
    }
    catch (const std::exception& error)
    {
        std::cerr << error.what() << '\n';
        return 1;
    }
}
