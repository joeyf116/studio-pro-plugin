// Compile as C++20. No JUCE or licensed amp required.
#include "../app/AmpSchedule.h"
#include <cassert>
#include <limits>

int main()
{
    AmpSchedule schedule;
    assert (schedule.at (0) == -1);
    assert (! schedule.add (1, 0));
    assert (! schedule.add (0, -1));
    assert (schedule.add (0, 0));
    assert (! schedule.add (0, 1));
    assert (! schedule.add (std::numeric_limits<double>::infinity(), 1));
    assert (schedule.add (3.75, 1));
    assert (schedule.add (10, 0)); // repeat back to first printed bar
    assert (! schedule.add (4, 2));
    assert (schedule.add (13.75, 1));
    assert (schedule.at (-1.5) == 0); // count-in or backing intro
    assert (schedule.at (3.749) == 0);
    assert (schedule.at (3.75) == 1);
    assert (schedule.at (10) == 0);
    assert (schedule.at (20) == 1);
    assert (schedule.at (1.25) == 0); // seek or loop wrap
    assert (schedule.at (7.5) == 1);
}
