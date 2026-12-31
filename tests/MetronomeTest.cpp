#include "../core/Metronome.h"
#include <cassert>
#include <iostream>
#include <vector>

static std::vector<float> render (Metronome& m, int count, int rate)
{
    std::vector<float> left (count), right (count);
    for (int i = 0; i < count; i += 313)
    {
        float* channels[] { left.data() + i, right.data() + i };
        m.render (channels, 2, std::min (313, count-i), rate);
    }
    assert (left == right);
    return left;
}

int main()
{
    Metronome m;
    Metronome::Settings s;
    s.bpm = 137;
    for (int rate : {44100, 48000, 96000})
        for (int div = 1; div <= 7; ++div)
        {
            m.stop();
            s.division = div;
            m.configure (s);
            auto samples = render (m, rate * 10, rate);
            int fired = 0, expected = 0;
            for (int i = 1; i < (int) samples.size(); ++i)
                if (samples[i] != 0 && samples[i-1] == 0 && (i == 1 || samples[i-2] == 0)) ++fired;
            for (int beat = 0; beat < 24; ++beat)
                for (int part = 0; part < (div == 7 ? 2 : div); ++part)
                {
                    double at = (beat + (div == 7 ? part * 2.0 / 3 : (double) part/div))*60*rate/s.bpm;
                    int onset = (int) std::ceil (at-1e-7) + 1;
                    if (onset >= (int) samples.size()) continue;
                    assert (samples[onset-1] == 0 && samples[onset] != 0);
                    ++expected;
                }
            assert (fired == expected);
        }
    s.bpm = 120; s.beats = 3; s.division = 1; s.gap = 1; s.accents[2] = 0;
    for (int voice = 0; voice < 4; ++voice)
    {
        s.sound = voice;
        m.stop();
        m.configure (s);
        auto data = render (m, 145000, 48000);
        assert (data[1] != 0 && data[24001] != 0 && data[144001] != 0);
        for (int i = 48000; i < 144000; ++i) assert (data[i] == 0);
        assert (m.indicator() == 2000);
    }
    m.stop();
    assert (m.indicator() == -1);
    for (auto sample : render (m, 300, 48000)) assert (sample == 0);
    m.configure (s);
    render (m, 12000, 48000);
    s.bpm = 60;
    m.configure (s);
    render (m, 24000, 48000);
    assert (m.indicator() == 0);
    render (m, 10, 48000);
    assert (m.indicator() == 10);
    std::cout << "Metronome rates, timing, voices, gaps, mute, restart and live tempo passed\n";
}
