#include "../core/BackingSync.h"
#include <cassert>
#include <iostream>
#include <string>
#include <random>

int main()
{
    constexpr int rate = 44100;
    std::vector<double> notes;
    std::mt19937 random (1234);
    for (int i = 0; i < 95; ++i)
        notes.push_back (2 + 0.375 * i + (random() % 4) * 0.05);

    auto match = [&] (double offset, double speed, double centre, bool silence = false)
    {
        std::vector<float> audio (rate * 46), right (audio.size());
        if (! silence)
        {
            std::normal_distribution<float> noise (0, 0.01f);
            for (auto& x : audio) x = noise (random);
            for (size_t i = 0; i < notes.size(); ++i)
            {
                if (i % 7 == 6) continue; // part missing from the recording
                const int begin = (int) ((notes[i] * speed + offset) * rate);
                for (int j = 0; j < rate / 3; ++j)
                    if (begin + j >= 0 && begin + j < (int) audio.size())
                        audio[(size_t) (begin + j)] += (float) (0.4 * std::sin (0.06 * j) * std::exp (-18.0 * j / rate));
            }
        }
        std::transform (audio.begin(), audio.end(), right.begin(), [] (float x) { return -x; });
        const float* channels[] { audio.data(), right.data() };
        auto result = BackingSync::estimate (channels, 2, (int) audio.size(), rate, notes, centre);
        std::cout << offset << " at " << speed << " -> " << (result ? std::to_string (*result) : "uncertain") << std::endl;
        return result;
    };
    for (double offset : { 0.0, 3.27, -1.15, 6.432 })
    {
        const auto result = match (offset, 1, 0);
        assert (result && std::abs (*result - offset) <= 0.02);
    }
    const auto centred = match (4.12, 1, 32);
    assert (centred && std::abs (*centred - 4.12) <= 0.02);
    assert (! match (2, 1, 0, true));
    assert (! match (2, 1.04, 0));
    for (size_t i = 0; i < notes.size(); ++i) notes[i] = i * 0.4;
    assert (! match (3, 1, 0)); // indistinguishable pulse offsets
    notes.resize (8);
    assert (! match (3, 1, 0));
}
