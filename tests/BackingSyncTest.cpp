#include "../core/BackingSync.h"
#include <cstdlib>
#include <iostream>
#include <random>
#include <string>

// Not assert(): these must also run in builds that define NDEBUG.
static void check (bool ok, const char* what)
{
    if (ok) return;
    std::cerr << "FAILED: " << what << std::endl;
    std::exit (1);
}

int main()
{
    constexpr int rate = 44100;
    using Notes = std::vector<BackingSync::Note>;
    std::mt19937 random (1234);

    // Render `heard` with decaying tones (noise bursts for drums), then match `score` against it.
    auto match = [&] (const Notes& score, const Notes& heard, double offset, double speed, double centre, double length = 60)
    {
        std::vector<float> audio ((size_t) (rate * length)), right (audio.size());
        std::normal_distribution<float> noise (0, 0.01f), burst (0, 0.3f);
        if (! heard.empty())
            for (auto& x : audio) x = noise (random);
        for (const auto& note : heard)
        {
            const int begin = (int) ((note.time * speed + offset) * rate);
            const double step = 2 * 3.14159265358979 * 440 * std::pow (2.0, (note.pitch - 69) / 12.0) / rate;
            for (int j = 0; j < rate / 3; ++j)
                if (begin + j >= 0 && begin + j < (int) audio.size())
                    audio[(size_t) (begin + j)] += (float) (std::exp (-12.0 * j / rate)
                        * (note.pitch < 0 ? burst (random) : 0.3 * std::sin (step * j)));
        }
        std::transform (audio.begin(), audio.end(), right.begin(), [] (float x) { return -x; });    // out of phase
        const float* channels[] { audio.data(), right.data() };
        auto result = BackingSync::estimate (channels, 2, (int) audio.size(), rate, score, centre);
        std::cout << offset << " at " << speed << " -> " << (result ? std::to_string (*result) : "uncertain") << std::endl;
        return result;
    };
    auto near = [] (std::optional<double> result, double offset) { return result && std::abs (*result - offset) <= 0.02; };

    Notes melody;
    const int scale[] { 45, 48, 50, 52, 55, 57, 60, 62, 64, 67 };
    for (int i = 0; i < 95; ++i)
        melody.push_back ({ 2 + 0.375 * i + (random() % 4) * 0.05, scale[random() % 10] });
    Notes partial;
    for (size_t i = 0; i < melody.size(); ++i)
        if (i % 7 != 6) partial.push_back (melody[i]);     // part missing from the recording

    for (double offset : { 0.0, 3.27, -1.15, 6.432 })
        check (near (match (melody, partial, offset, 1, 0), offset), "finds the offset");
    check (near (match (melody, partial, 4.12, 1, 32), 4.12), "finds it from a distant starting point");
    check (! match (melody, {}, 2, 1, 0), "rejects silence");
    check (! match (melody, partial, 2, 1.04, 0), "rejects a different tempo");

    // Every bar has the same rhythm, so only the harmony can tell one bar from the next, and the
    // recording holds a bass and chords instead of the written part.
    Notes riff, backing;
    for (int bar = 0; bar < 32; ++bar)
    {
        const int root = 38 + (int) (random() % 12);
        for (int i : { 0, 1, 3, 4, 6 })
        {
            const int chord[] { 12, 19, 24, 28 };
            riff.push_back ({ bar * 2 + i * 0.25, root + chord[i % 4] });
            for (int tone : { 0, 7, 16 }) backing.push_back ({ bar * 2 + i * 0.25, root + tone });
        }
    }
    check (near (match (riff, backing, 0.667, 1, 0, 70), 0.667), "matches a backing track without the part");

    Notes pulse;
    for (int i = 0; i < 95; ++i) pulse.push_back ({ i * 0.4, 57 });
    check (! match (pulse, pulse, 3, 1, 0), "rejects indistinguishable pulses");
    pulse.resize (8);
    check (! match (pulse, pulse, 3, 1, 0), "rejects very short scores");

    Notes drums;
    for (const auto& note : melody) drums.push_back ({ note.time, -1 });
    const auto beat = match (drums, drums, 3.27, 1, 0);
    check (! beat || near (beat, 3.27), "never misplaces a drum part");
    std::cout << "ok" << std::endl;
}
