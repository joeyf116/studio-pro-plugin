#pragma once
#include <algorithm>
#include <cmath>
#include <vector>
#include <iterator>

// Times are score seconds, already expanded into playback order (including repeats).
class AmpSchedule
{
public:
    bool add (double seconds, int slot)
    {
        if (! std::isfinite (seconds) || seconds < 0 || slot < 0
            || (events.empty() ? seconds != 0 : seconds <= events.back().time)) return false;
        events.push_back ({ seconds, slot });
        return true;
    }

    int at (double position) const noexcept
    {
        if (events.empty()) return -1;
        const auto next = std::upper_bound (events.begin(), events.end(), position,
            [] (double time, const Event& e) { return time < e.time; });
        return (next == events.begin() ? events.front() : *std::prev (next)).slot;
    }

private:
    struct Event { double time; int slot; };
    std::vector<Event> events;
};
