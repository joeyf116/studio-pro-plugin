#pragma once

#include <algorithm>
#include <array>
#include <cmath>
#include <optional>
#include <vector>

namespace BackingSync
{
    // Compare attacks in score seconds with the local audio, independent of playback speed.
    // A constant offset is intentional: we never stretch a recording or rewrite the tempo map.
    inline std::optional<double> estimate (const float* const* audio, int channels, int samples,
                                           double rate, const std::vector<double>& notes, double centre)
    {
        constexpr int hz = 100, radius = 30 * hz, horizon = 180 * hz;
        if (! audio || channels < 1 || samples < 1 || ! std::isfinite (rate) || rate < 1000
            || ! std::isfinite (centre) || std::abs (centre) > 86400)
            return {};

        // Merge chords and very close grace notes. Timing comes from MIDI after tempo conversion.
        std::vector<int> attacks;
        for (const auto time : notes)
        {
            if (! std::isfinite (time) || time < 0 || time >= horizon / hz) continue;
            const int frame = (int) std::round (time * hz);
            if (attacks.empty() || frame - attacks.back() >= 4)
                attacks.push_back (frame);
        }
        if (attacks.size() < 16 || attacks.back() - attacks.front() < 6 * hz)
            return {};

        const int origin = (int) std::round (centre * hz) - radius;
        const int start = std::max (0, origin + attacks.front() - 8);
        const int stop = std::min ((int) (samples * (double) hz / rate), origin + 2 * radius + attacks.back() + 8);
        if (stop - start < 6 * hz) return {};

        // Positive changes in broadband and first-difference RMS catch both bass and pick/drum attacks.
        // Sum channel energies rather than samples so out-of-phase stereo material is retained.
        const int count = stop - start;
        std::vector<double> flux ((size_t) count);
        double lastRms = 0, lastHigh = 0;
        for (int f = 0; f < count; ++f)
        {
            const int begin = (int) ((start + f) * rate / hz);
            const int end = std::min (samples, (int) ((start + f + 1) * rate / hz));
            double energy = 0, high = 0;
            for (int c = 0; c < channels; ++c)
            {
                auto* src = audio[c];
                double prev = begin ? src[begin - 1] : 0;
                for (int i = begin; i < end; ++i)
                {
                    const double x = src[i];
                    energy += x * x;
                    high += (x - prev) * (x - prev);
                    prev = x;
                }
            }
            const double scale = 1.0 / ((end - begin) * channels);
            const double rms = std::sqrt (energy * scale);
            const double treble = std::sqrt (high * scale);
            flux[(size_t) f] = std::sqrt (std::max (0.0, rms - lastRms) + 2 * std::max (0.0, treble - lastHigh));
            lastRms = rms;
            lastHigh = treble;
        }

        // Smooth across +/- 30 ms and standardise so the thresholds do not depend on recording gain.
        std::vector<double> envelope (flux.size());
        double sum = 0, squares = 0;
        for (int i = 3; i < count - 3; ++i)
        {
            double value = 0;
            for (int k = -3; k <= 3; ++k)
                value += (4 - std::abs (k)) * flux[(size_t) (i + k)];
            envelope[(size_t) i] = value;
            sum += value;
            squares += value * value;
        }
        const double mean = sum / count;
        const double variance = squares / count - mean * mean;
        if (! (variance > 1.0e-10)) return {};
        const double deviation = std::sqrt (variance);
        for (auto& v : envelope) v = std::clamp ((v - mean) / deviation, -2.0, 5.0);

        // Score three independent groups. Reject periodic aliases, silence, weak matches
        // and recordings whose best offset changes significantly across the song.
        struct Match { std::array<double, 3> group {}; double total = 0; };
        std::vector<Match> matches (2 * radius + 1);
        const auto n = attacks.size();
        for (size_t lag = 0; lag < matches.size(); ++lag)
        {
            auto& match = matches[lag];
            for (size_t i = 0; i < n; ++i)
            {
                const int frame = attacks[i] + origin + (int) lag - start;
                const double value = frame >= 0 && frame < count ? envelope[(size_t) frame] : -0.5;
                match.group[i * 3 / n] += value;
                match.total += value;
            }
        }
        const auto best = std::max_element (matches.begin(), matches.end(),
            [] (const Match& a, const Match& b) { return a.total < b.total; });
        if (best->total < std::max (0.45 * n, 5.0 * std::sqrt ((double) n))) return {};
        for (const auto& m : matches)
        {
            if (std::abs (&m - &*best) < 8) continue;
            if (m.total > best->total * 0.90) return {};
            for (size_t g = 0; g < 3; ++g)
                if (best->group[g] < 0.06 * n || m.group[g] > 1.5 * best->group[g]) return {};
        }
        return (origin + (int) (best - matches.begin())) / (double) hz;
    }
}
