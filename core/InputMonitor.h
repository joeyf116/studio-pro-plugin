#pragma once
#include <array>
#include <atomic>
#include <algorithm>
#include <cmath>

// Single audio writer, single UI reader. Skip frames if the UI is busy.
// Estimate pitch on the UI thread from ~86 ms of decimated mono input.
class InputMonitor
{
    static constexpr int length = 1024;
    std::array<float,length> frame {};
    std::atomic<bool> ready {false};
    int index = 0, stride = 4, count = 0, cooldown = 0;
    float sum = 0, envelope = 0, rate = 48000, frameRate = 12000;
    bool armed = true;
public:
    std::atomic<bool> enabled {false};
    std::atomic<double> onset {-1};
    void prepare (double sr)
    {
        rate = (float) sr;
        stride = std::max (1, (int) std::round (sr / 12000));
        index = count = cooldown = 0;
        sum = envelope = 0;
        armed = true;
    }
    void push (const float* left, const float* right, int samples, double pos, double speed)
    {
        if (! enabled.load()) { index = count = 0; sum = 0; return; }
        bool writing = ! ready.load();
        for (int i = 0; i < samples; ++i)
        {
            const float v = (left[i] + right[i]) * 0.5f;
            envelope = std::max (std::abs (v), envelope * (1.0f - 45.0f / rate));
            if (cooldown > 0) --cooldown;
            if (envelope < 0.012f) armed = true;
            if (armed && cooldown == 0 && envelope > 0.035f)
            {
                if (pos >= 0) onset = pos + i * speed / rate;
                armed = false;
                cooldown = (int) (rate * 0.08f);
            }
            if (!writing) continue;
            sum += v;
            if (++count < stride) continue;
            frame[(size_t)index++] = sum / (float)stride;
            count = 0; sum = 0;
            if (index == length)
            {
                index = 0;
                frameRate = rate / (float)stride;
                writing = false;
                ready = true;
            }
        }
    }
    double readHz()
    {
        if (! ready.load()) return -1;
        auto data = frame;
        const double sr = frameRate;
        ready = false;
        // Cumulative mean normalized difference. Reject quiet or aperiodic input.
        constexpr int window = length / 2;
        double energy = 0;
        for (int i=0;i<window;++i) energy += data[(size_t)i]*data[(size_t)i];
        if (energy < 0.000025 * window) return 0;
        double total = 0, prev = 1, before = 1;
        for (int lag=1;lag<=std::min(window,(int)(sr/35));++lag)
        {
            double diff = 0;
            for (int i=0;i<window;++i)
            {
                const double x = data[(size_t)i]-data[(size_t)(i+lag)];
                diff += x*x;
            }
            total += diff;
            const double d = total > 0 ? diff*lag/total : 1;
            if (lag-1 >= sr/1400 && prev < 0.12 && prev < before && prev <= d)
                return sr / (lag-1 + 0.5*(before-d)/(before+d-2*prev));
            before = prev;
            prev = d;
        }
        return 0;
    }
};
