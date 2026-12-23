#pragma once

#include <algorithm>
#include <array>
#include <cmath>
#include <complex>
#include <optional>
#include <vector>

namespace BackingSync
{
    struct Note
    {
        double time = 0;    // score seconds
        int pitch = -1;     // MIDI note, or -1 for drums, which only count as attacks
    };

    namespace detail
    {
        constexpr int hz = 100;                 // analysis frames per second
        constexpr int lowest = 36, highest = 95;
        using Row = std::vector<float>;

        // In-place radix-2 FFT. The size is a power of two.
        inline void fft (std::vector<std::complex<float>>& x, const std::vector<std::complex<float>>& twiddle)
        {
            const size_t n = x.size();
            for (size_t i = 1, j = 0; i < n; ++i)
            {
                size_t bit = n >> 1;
                for (; j & bit; bit >>= 1) j ^= bit;
                j ^= bit;
                if (i < j) std::swap (x[i], x[j]);
            }
            for (size_t len = 2; len <= n; len <<= 1)
                for (size_t i = 0; i < n; i += len)
                    for (size_t k = 0; k < len / 2; ++k)
                    {
                        const auto w = twiddle[k * (n / len)], b = x[i + k + len / 2];
                        const std::complex<float> v (b.real() * w.real() - b.imag() * w.imag(),
                                                     b.real() * w.imag() + b.imag() * w.real());
                        x[i + k + len / 2] = x[i + k] - v;
                        x[i + k] += v;
                    }
        }

        // Robust z-score: how far each value stands out from the typical one.
        inline void standardise (std::vector<double>& v)
        {
            auto middle = [] (std::vector<double> s)
            {
                std::nth_element (s.begin(), s.begin() + (long) (s.size() / 2), s.end());
                return s[s.size() / 2];
            };
            const double centre = middle (v);
            auto spread = v;
            for (auto& x : spread) x = std::abs (x - centre);
            const double scale = middle (spread) * 1.4826;
            for (auto& x : v) x = scale > 1.0e-9 ? (x - centre) / scale : 0.0;
        }
    }

    // Compare the score with the local audio, independent of playback speed.
    // A constant offset is intentional: we never stretch a recording or rewrite the tempo map.
    //
    // Three views of the recording vote on every offset within 30 seconds of the current one:
    //   - pitch: energy rising at each written note's own frequency
    //   - harmony: the written notes' pitch classes sounding while they are held
    //   - attacks: broadband level rises (picks and drums)
    // Pitch and harmony are what tell one bar from the next when the rhythm repeats, and harmony
    // still works on a backing track that leaves the written part out.
    inline std::optional<double> estimate (const float* const* audio, int channels, int samples,
                                           double rate, const std::vector<Note>& notes, double centre)
    {
        using namespace detail;
        constexpr int radius = 30 * hz, horizon = 360 * hz, lags = 2 * radius + 1;
        if (! audio || channels < 1 || samples < 1 || ! std::isfinite (rate) || rate < 8000
            || ! std::isfinite (centre) || std::abs (centre) > 86400)
            return {};

        struct Event { int frame, pitch; };
        std::vector<Event> events;
        for (const auto& note : notes)
            if (std::isfinite (note.time) && note.time >= 0 && note.time < horizon / hz)
                events.push_back ({ (int) std::round (note.time * hz), note.pitch });
        std::sort (events.begin(), events.end(), [] (auto& a, auto& b) { return a.frame < b.frame; });

        // Merge chords and very close grace notes for the attack view.
        std::vector<int> attacks;
        for (const auto& e : events)
            if (attacks.empty() || e.frame - attacks.back() >= 4)
                attacks.push_back (e.frame);
        if (attacks.size() < 16 || attacks.back() - attacks.front() < 6 * hz)
            return {};

        const int origin = (int) std::round (centre * hz) - radius;
        const int start = std::max (0, origin + attacks.front() - hz);
        const int stop = std::min ((int) (samples * (double) hz / rate), origin + 2 * radius + attacks.back() + hz);
        const int count = stop - start;
        if (count < 6 * hz) return {};

        // --- Attacks: positive changes in broadband and first-difference RMS. Channel energies are
        // summed rather than samples so out-of-phase stereo material is retained.
        std::vector<double> flux ((size_t) count), envelope ((size_t) count);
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
            const double scale = 1.0 / (std::max (1, end - begin) * channels);
            const double rms = std::sqrt (energy * scale), treble = std::sqrt (high * scale);
            if (f > 0)  // the first frame has nothing to rise from
                flux[(size_t) f] = std::sqrt (std::max (0.0, rms - lastRms) + 2 * std::max (0.0, treble - lastHigh));
            lastRms = rms;
            lastHigh = treble;
        }

        // Smooth across +/- 30 ms and standardise so the result does not depend on recording gain.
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

        // --- Pitches: log level of each semitone from C2 to B6, from a ~190 ms window at ~11 kHz.
        // Both stereo channels share one complex FFT; their powers add.
        constexpr int size = 2048;
        const int step = std::max (1, (int) (rate / 11025));
        const double low = rate / step;
        std::vector<std::complex<float>> twiddle (size / 2), block (size);
        std::vector<float> window (size);
        for (int i = 0; i < size; ++i)
        {
            const double angle = 2 * 3.14159265358979323846 * i / size;
            window[(size_t) i] = (float) ((0.5 - 0.5 * std::cos (angle)) * 4.0 / size);
            if (i < size / 2) twiddle[(size_t) i] = { (float) std::cos (angle), (float) -std::sin (angle) };
        }

        constexpr int pitches = highest - lowest + 1;
        std::array<std::array<int, 2>, pitches> bins {};
        for (int p = 0; p < pitches; ++p)
        {
            const double bin = 440 * std::pow (2.0, (p + lowest - 69) / 12.0) * size / low;
            const int nearest = (int) std::round (bin);
            bins[(size_t) p] = { std::min (nearest, (int) std::ceil (bin * 0.972)),
                                 std::max (nearest, (int) std::floor (bin * 1.029)) };
        }

        std::vector<Row> level (pitches, Row ((size_t) count));
        std::vector<Row> harmony (12, Row ((size_t) count + 1));    // running totals once filled
        const long long origin11k = (long long) (start * rate / hz) / step - size / 2;
        std::vector<std::complex<float>> stereo ((size_t) (count * low / hz) + 2 * size);
        for (size_t i = 0; i < stereo.size(); ++i)      // average down to ~11 kHz
        {
            float l = 0, r = 0;
            for (long long at = (origin11k + (long long) i) * step, k = 0; k < step; ++k, ++at)
                if (at >= 0 && at < samples)
                {
                    l += audio[0][at];
                    if (channels > 1) r += audio[1][at];
                }
            stereo[i] = { l / (float) step, r / (float) step };
        }
        for (int f = 0; f < count; f += 2)      // the window is far longer than a frame, so fill in between
        {
            const auto* source = stereo.data() + (size_t) (f * low / hz);
            for (size_t i = 0; i < size; ++i) block[i] = source[i] * window[i];
            fft (block, twiddle);

            std::array<float, 12> chroma {};
            for (int p = 0; p < pitches; ++p)
            {
                float power = 0;
                for (int b = bins[(size_t) p][0]; b <= bins[(size_t) p][1]; ++b)
                    power = std::max (power, 0.5f * (std::norm (block[(size_t) b]) + std::norm (block[(size_t) (size - b)])));
                const float value = std::log1p (1000.0f * std::sqrt (power));
                auto& row = level[(size_t) p];
                row[(size_t) f] = value;
                if (f > 0) row[(size_t) f - 1] = 0.5f * (row[(size_t) f - 2] + value);
                chroma[(size_t) ((p + lowest) % 12)] += value;
            }
            float average = 0, norm = 0;
            for (auto v : chroma) average += v / 12;
            for (auto& v : chroma) { v -= average; norm += v * v; }
            for (size_t c = 0; c < 12; ++c)
            {
                harmony[c][(size_t) f + 1] = chroma[c] / (std::sqrt (norm) + 1);
                if (f + 1 < count) harmony[c][(size_t) f + 2] = harmony[c][(size_t) f + 1];
            }
        }
        // Remove each pitch class's usual level: chord changes are the evidence, the song's key is not.
        for (auto& row : harmony)
        {
            double usual = 0, total = 0;
            for (auto v : row) usual += v / count;
            for (size_t i = 1; i < row.size(); ++i)
                row[i] = (float) (total += row[i] - usual);
        }

        // --- Score every offset, with the notes also split into thirds of the song.
        constexpr int rise = 6;
        std::array<std::vector<double>, 9> votes;   // [view * 3 + third]
        for (auto& v : votes) v.assign (lags, 0.0);
        for (size_t i = 0; i < events.size(); ++i)
        {
            const auto& e = events[i];
            if (e.pitch < lowest || e.pitch > highest) continue;
            const size_t third = i * 3 / events.size();
            // Listen to the harmony only until the next note: overrunning into the next chord
            // would favour offsets that are early.
            const auto next = std::upper_bound (attacks.begin(), attacks.end(), e.frame + 3);
            const int hold = next == attacks.end() ? hz / 2 : std::min (hz / 2, *next - e.frame);
            const auto& row = level[(size_t) (e.pitch - lowest)];
            const auto& chord = harmony[(size_t) (e.pitch % 12)];
            for (int lag = 0; lag < lags; ++lag)
            {
                const int f = e.frame + origin + lag - start;
                if (f >= rise && f < count - rise)
                    votes[third][(size_t) lag] += row[(size_t) (f + rise)] - row[(size_t) (f - rise)];
                votes[3 + third][(size_t) lag] += chord[(size_t) std::clamp (f + hold, 0, count)]
                                                - chord[(size_t) std::clamp (f, 0, count)];
            }
        }
        for (size_t i = 0; i < attacks.size(); ++i)
            for (int lag = 0; lag < lags; ++lag)
            {
                const int f = attacks[i] + origin + lag - start;
                votes[6 + i * 3 / attacks.size()][(size_t) lag] += f >= 0 && f < count ? envelope[(size_t) f] : -0.5;
            }

        std::vector<double> total (lags, 0.0);
        std::array<std::vector<double>, 3> parts;
        for (auto& part : parts) part.assign (lags, 0.0);
        for (size_t view = 0; view < 3; ++view)
        {
            std::vector<double> whole (lags);
            for (size_t third = 0; third < 3; ++third)
            {
                auto& v = votes[view * 3 + third];
                for (size_t i = 0; i < lags; ++i) whole[i] += v[i];
                standardise (v);
                for (size_t i = 0; i < lags; ++i) parts[third][i] += v[i];
            }
            standardise (whole);
            for (size_t i = 0; i < lags; ++i) total[i] += whole[i];
        }
        standardise (total);
        for (auto& part : parts) standardise (part);

        const int best = (int) (std::max_element (total.begin(), total.end()) - total.begin());
        double rival = 0;
        for (int lag = 0; lag < lags; ++lag)
            if (std::abs (lag - best) > 25) rival = std::max (rival, total[(size_t) lag]);
        // A steady recording favours the same offset throughout the song. Free time or a different
        // tempo does not, and no single offset would fix it.
        int agreeing = 0;
        std::array<double, 3> support, own;
        for (size_t p = 0; p < 3; ++p)
        {
            const auto& part = parts[p];
            support[p] = *std::max_element (part.begin() + std::max (0, best - 3), part.begin() + std::min (lags, best + 4));
            own[p] = *std::max_element (part.begin(), part.end());
            agreeing += support[p] >= 3 && support[p] >= 0.85 * own[p];
        }
#ifdef BACKING_SYNC_TRACE
        BACKING_SYNC_TRACE ((origin + best) / (double) hz, total[(size_t) best], rival, support, own);
#endif
        if (total[(size_t) best] < 6 || total[(size_t) best] < 1.2 * rival || agreeing < 2)
            return {};

        // The long pitch window blurs timing, so settle the last few hundredths on the attacks alone.
        int exact = best;
        double strongest = -1.0e9;
        for (int lag = std::max (0, best - 5); lag <= std::min (lags - 1, best + 5); ++lag)
        {
            double value = 0;
            for (auto frame : attacks)
            {
                const int f = frame + origin + lag - start;
                if (f >= 0 && f < count) value += envelope[(size_t) f];
            }
            if (value > strongest) { strongest = value; exact = lag; }
        }
        return (origin + exact) / (double) hz;
    }
}
