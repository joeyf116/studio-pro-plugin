// Offline mapping test. Optional --probe opens and closes the port without sending MIDI.
#include "Flow8Midi.h"
#include <iostream>
#include <stdexcept>
static void check (bool ok) { if (!ok) throw std::runtime_error ("FLOW 8 mapping check failed"); }
int main (int argc, char** argv)
{
    using Flow8::message;
    check (Flow8::matches ("BEHRINGER FLOW 8 MIDI OUT"));
    check (!Flow8::matches ("Microsoft GS Wavetable Synth"));
    check (message (5, 8, 37, false)->getRawData()[0] == 0xb4);
    check (message (6, 17, 127, false)->getControllerNumber() == 17);
    check (message (7, 7, 0, false)->getControllerValue() == 0);
    check (!message (7, 8, 1, false) && !message (7, 11, 1, false));
    check (!message (3, 12, 127, true) && !message (2, 12, 127, false));
    check (message (2, 12, 127, true)->isController());
    check (message (10, 19, 64, false)->getChannel() == 10);
    check (!message (11, 8, 1, false) && !message (9, 10, 1, false));
    check (!message (13, 7, 40, false) && !message (1, 13, 1, false));
    check (message (15, -1, 16, false)->getProgramChangeNumber() == 16);
    check (message (16, -2, 127, false)->getNoteNumber() == 0);
    check (!message (16, -1, 16, false) && !message (16, -1, 0, true));
    check (message (16, -1, 15, true)->getRawData()[0] == 0xcf);
    check (!message (14, 1, 101, false) && !message (8, 7, 128, false));
    std::cout << "FLOW 8 MIDI checks passed\n";
    if (argc == 2 && juce::String (argv[1]) == "--probe")
    {
        juce::ScopedJuceInitialiser_GUI init;
        Flow8::Remote remote;
        for (auto device : juce::MidiOutput::getAvailableDevices())
        {
            if (!Flow8::matches (device.name)) continue;
            juce::var request (new juce::DynamicObject());
            request.getDynamicObject()->setProperty ("cmd","connect");
            request.getDynamicObject()->setProperty ("id", device.identifier);
            auto reply = remote.handle (request);
            std::cout << device.name << " opened: " << remote.connected() << " " << reply["error"].toString() << "\n";
            if (!remote.connected()) return 2;
            request.getDynamicObject()->setProperty ("cmd","disconnect");
            remote.handle (request);
            return remote.connected() ? 3 : 0;
        }
        std::cout << "No matching MIDI output\n";
        return 4;
    }
}
