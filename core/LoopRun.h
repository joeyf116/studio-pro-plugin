#pragma once
#include <algorithm>
#include <array>
#include <atomic>
#include <cmath>
#include <cstdint>
#include <memory>
#include <vector>

// One audio-thread clock. All storage is allocated before publishing a run.
// The editor reads a take only after completed publishes both channels.
struct LoopRun
{
    using Frame = std::int64_t;
    using Clip = std::vector<float>; // interleaved stereo
    static constexpr int limit = 8;
    struct Mix
    {
        std::atomic<float> left { 1 }, right { 1 };
    };
    struct Beat { int frame; bool accent; };
    std::array<Mix, limit> mix;
    std::array<std::shared_ptr<Clip>, limit> layers;
    std::shared_ptr<Clip> replacement;
    std::vector<Beat> grid, intro;
    double start = 0, speed = 1, rate = 48000;
    int length = 0, latency = 0, countFrames = 0, initial = 0;
    bool freeClick = false, freeMode = false, preRoll = false, stopAfter = false, continuous = false;
    std::atomic<bool> finished { false }, introOnly { false };
    std::atomic<int> completed { 0 }, cursor { 0 }, remaining { 0 }, arm { -1 };
    enum Phase { playback, waiting, counting, recording, tail };
    std::atomic<int> phase { playback };

    // Private to the audio thread after publication.
    Frame clock = 0, punch = -1;
    int replaced = -1;
    int target = -1, written = 0, pulse = -1;
    bool high = false;
    float click = 0;
    void startPass (int index, int lead)
    {
        clock = -lead;
        punch = index < 0 ? -1 : 0;
        target = index;
        phase = lead ? counting : index < 0 ? playback : recording;
    }

    int visible() const { return std::max (initial, completed.load()); }

    void schedule (int index)
    {
        // Arm at the first wrap with the *entire* requested lead still ahead.
        const Frame earliest = clock + countFrames;
        punch = ((earliest + length - 1) / length) * length;
        target = index;
    }

    // Called for each segment up to the wrap. Capture precedes layer/guide mix.
    void process (float* l, float* r, int frames, float clickGain)
    {
        if (const int index = arm.exchange (-1); index >= 0 && target < 0)
            schedule (index);
        const bool mono = l == r;
        const int fade = std::min (length / 4, (int) (rate * .002));
        const auto& beatsInBlock = clock < 0 ? intro : grid;
        const int first = clock < 0 ? (int) clock : (int) (clock % length);
        auto beat = std::lower_bound (beatsInBlock.begin(), beatsInBlock.end(), first,
            [] (Beat b, int f) { return b.frame < f; });
        float gains[limit][2] {};
        for (int j = 0; j < limit; ++j)
        {
            gains[j][0] = mix[(size_t) j].left.load();
            gains[j][1] = mix[(size_t) j].right.load();
        }
        int audible = visible();
        for (int i = 0; i < frames; ++i)
        {
            const int pos = clock < 0 ? -1 : (int) (clock % length);
            const auto distance = punch - clock;
            const bool cue = clock < 0 || (target >= 0 && distance > 0 && distance <= countFrames);
            if (beat != beatsInBlock.end() && beat->frame == first+i)
            {
                // A new count can start while compensating the preceding
                // take's tail, notably for a one-bar continuous loop.
                const bool nextCount = continuous && target >= 0 && target+1 < limit
                    && clock >= punch+length && countFrames > 0 && countFrames % length == 0;
                if (cue || nextCount || (freeClick && freeMode))
                {
                    high = beat->accent;
                    pulse = 0;
                }
                ++beat;
            }
            const int offset = pos * 2;
            float a = l[i], b = r[i];
            if (target >= 0)
            {
                const auto at = clock - punch - latency;
                if (at >= 0 && at < length)
                {
                    auto& data = target < initial ? *replacement : *layers[(size_t) target];
                    const auto gain = fade ? std::min (1.f, (float) std::min (at, length-1-at) / (float) fade) : 1.f;
                    data[(size_t) at*2] = gain*a;
                    data[(size_t) at*2+1] = gain*b;
                    ++written;
                }
            }
            // The compensated tail is still being captured during the first
            // milliseconds of replay. Only read the already recorded prefix.
            const bool wrap = target >= 0 && clock >= punch + length;
            if (wrap && ! stopAfter) audible = std::max (audible, target+1);
            if (pos >= 0 && ! (wrap && stopAfter))
                for (int j = 0; j < audible; ++j)
                {
                    if (j == target && j < initial && clock >= punch && !wrap) continue;
                    const auto& data = j == replaced && (completed.load() != 0 || (wrap && j == target))
                                     ? *replacement : *layers[(size_t) j];
                    a += data[(size_t) offset] * gains[j][0];
                    b += data[(size_t) offset+1] * gains[j][1];
                }
            if (pulse >= 0)
            {
                const auto t = pulse++ / rate;
                click = (float) (.55 * std::sin ((high ? 1560 : 1040)*6.283185307*t)*std::exp (-180*t)) * clickGain;
                if (t >= .035) { pulse = -1; click = 0; }
                a += click; b += click;
            }
            l[i] = mono ? (a+b)*.5f : a;
            if (! mono) r[i] = b;
            ++clock;
            if (written == length)
            {
                const int done = std::max (initial, target + 1);
                audible = std::max (audible, done);
                completed.store (done);
                target = -1;
                written = 0;
                if (stopAfter) { finished = true; break; }
                if (continuous && done < limit)
                {
                    if (countFrames == 0) { target = done; punch += length; }
                    else
                    {
                        // A full intervening pass is available even while its
                        // first latency samples finish the preceding take.
                        punch += length + ((countFrames + length - 1) / length) * length;
                        target = done;
                    }
                }
            }
        }
        const auto pos = clock < 0 ? 0 : (int) (clock % length);
        cursor = pos;
        introOnly = clock < 0 && !preRoll;
        const auto distance = punch-clock;
        const bool cue = clock < 0 || (target >= 0 && distance > 0 && distance <= countFrames);
        int beats = 0;
        if (cue)
        {
            const auto& list = clock < 0 ? intro : grid;
            beats = (int) (list.end() - std::upper_bound (list.begin(), list.end(), clock < 0 ? clock : pos,
                [] (Frame f, Beat b) { return f < b.frame; }));
            if (clock >= 0) beats += (int) ((distance+pos)/length-1)*(int) grid.size();
        }
        remaining = cue ? beats+1 : 0;
        phase = cue ? counting : target < 0 ? playback : distance > 0 ? waiting
              : distance <= -length ? tail : recording;
    }
};
