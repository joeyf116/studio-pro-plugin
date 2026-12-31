#pragma once
#include <algorithm>
#include <array>
#include <atomic>
#include <cmath>
#include <cstdint>

// Free practice clock. All timing is measured in device samples, independent of
// the score transport, UI frame rate and audio callback block size.
class Metronome
{
public:
    struct Settings
    {
        int bpm = 100, beats = 4, division = 1, sound = 0, level = 50, gap = 0;
        std::array<int, 12> accents { 2,1,1,1,1,1,1,1,1,1,1,1 };
    };

    // Message thread only. The audio thread never waits on a settings edit.
    void configure (Settings s)
    {
        s.bpm = std::clamp (s.bpm, 30, 300);
        s.beats = std::clamp (s.beats, 1, 12);
        s.division = std::clamp (s.division, 1, 7); // 7 = swung eighths
        s.sound = std::clamp (s.sound, 0, 3);
        s.level = std::clamp (s.level, 0, 100);
        s.gap = std::clamp (s.gap, 0, 8);
        for (auto& a : s.accents) a = std::clamp (a, 0, 2);
        while (busy.test_and_set (std::memory_order_acquire)) {}
        pending = s;
        busy.clear (std::memory_order_release);
        if (!running())
        {
            display = -1;
            ++generation;
            enabled = true;
        }
    }
    void stop() { enabled = false; }
    bool running() const { return enabled.load(); }
    int indicator() const { return running() ? display.load() : -1; }

    // Audio thread. Returns beat position packed as bar * 1000 + beat * 10 + subdivision
    // via indicator(). Keep fractional overshoot to prevent cumulative rounding drift.
    void render (float* const* channels, int numChannels, int frames, double rate) noexcept
    {
        if (!running() || rate <= 0) return;
        const auto revision = generation.load();
        if (revision != seen)
        {
            seen = revision;
            phase = 0; bar = beat = sub = 0; age = 1;
        }
        if (!busy.test_and_set (std::memory_order_acquire))
        {
            if (config.division != pending.division)
            {
                sub = 0;
                while (sub < parts (pending) && offset (pending, sub) < phase) ++sub;
            }
            config = pending;
            busy.clear (std::memory_order_release);
        }
        if (beat >= config.beats) { beat = sub = 0; phase = 0; }
        const double step = config.bpm / (60.0 * rate);
        const double seconds = 1.0 / rate;
        for (int i = 0; i < frames; ++i)
        {
            if (phase >= 1.0 - 1e-10)
            {
                phase -= 1.0;
                sub = 0;
                if (++beat >= config.beats) { beat = 0; bar = (bar + 1) % 1000000; }
            }
            if (sub < parts (config) && phase + 1e-10 >= offset (config, sub))
            {
                display.store (bar * 1000 + beat * 10 + sub);
                const auto accent = config.accents[(size_t) beat];
                const bool quiet = config.gap && bar % (config.gap + 1) == config.gap;
                strength = quiet || !accent ? 0.f : sub ? .38f : accent == 2 ? 1.f : .68f;
                pitch = sub ? .78 : accent == 2 ? 1.4 : 1.0;
                voice = config.sound;
                age = 0;
                ++sub;
            }
            if (age < .032 && strength > 0)
            {
                const float sample = click() * strength * (float) config.level * .005f;
                for (int ch = 0; ch < numChannels; ++ch) channels[ch][i] += sample;
            }
            age += seconds;
            phase += step;
        }
    }

private:
    static int parts (const Settings& s) { return s.division == 7 ? 2 : s.division; }
    static double offset (const Settings& s, int i)
    {
        return s.division == 7 ? i * (2.0 / 3.0) : (double) i / s.division;
    }
    float click() noexcept
    {
        const double t = age * pitch * 6.283185307179586;
        const double envelope = std::min (1.0, (.032 - age) * 250);
        switch (voice)
        {
            case 1: return (float) (envelope * std::exp (-160 * age) *
                                     (.7 * std::sin (820*t) + .3 * std::sin (1790*t)));
            case 2:
                noise = noise * 1664525u + 1013904223u;
                return (float) (envelope * std::exp (-220 * age) *
                                ((double) (noise >> 16) / 32768.0 - 1.0));
            case 3: return (float) (envelope * std::exp (-115 * age) * std::sin (530*t));
            default: return (float) (envelope * std::exp (-210 * age) * std::sin (1250*t));
        }
    }
    Settings pending, config;
    std::atomic_flag busy = ATOMIC_FLAG_INIT;
    std::atomic<bool> enabled { false };
    std::atomic<int> display { -1 };
    std::atomic<unsigned> generation { 0 };
    unsigned seen = 0;
    std::uint32_t noise = 42;
    int bar = 0, beat = 0, sub = 0, voice = 0;
    double phase = 0, age = 1, pitch = 1;
    float strength = 0;
};
