#pragma once
#include <juce_audio_devices/juce_audio_devices.h>
#include <optional>

// Behringer FLOW 8 Quick Start Guide, pp. 44-45. Channels here are 1-based.
// Only expose documented mixer operations. Never use the system default MIDI port.
namespace Flow8
{
    inline bool matches (const juce::String& name)
    {
        return name.toLowerCase().removeCharacters (" -_").contains ("flow8");
    }

    inline std::optional<juce::MidiMessage> message (int channel, int cc, int value, bool confirmed)
    {
        if (value < 0 || value > 127) return {};
        if (cc == -1)
        {
            if (channel < 14 || channel > 16 || value < 1 || value > 16) return {};
            if (channel == 16 && !confirmed) return {};
            return juce::MidiMessage::programChange (channel, value);
        }
        if (cc == -2 && channel == 16 && value == 127)
            return juce::MidiMessage::noteOn (16, 0, (juce::uint8) 127);

        bool allowed = false;
        if (channel >= 1 && channel <= 7)
            allowed = (cc >= 1 && cc <= 7) || cc == 10 || (cc >= 14 && cc <= 17)
                   || (channel <= 6 && (cc == 8 || cc == 9 || (cc == 11 && value <= 100)))
                   || (channel <= 2 && cc == 12 && confirmed);
        else if (channel >= 8 && channel <= 12)
            allowed = cc == 7 || (channel == 8 && cc == 10)
                   || (channel <= 10 && (cc == 8 || (cc >= 11 && cc <= 19)));
        else if (channel == 14 || channel == 15)
            allowed = (cc == 1 && value <= 100) || cc == 2;
        else if (channel == 16)
            allowed = cc == 1;

        if (!allowed) return {};
        return juce::MidiMessage::controllerEvent (channel, cc, value);
    }

    class Remote
    {
    public:
        juce::var handle (const juce::var& request)
        {
            const auto command = request.getProperty ("cmd", "").toString();
            if (command == "scan") return status();
            if (command == "disconnect") { port.reset(); return status(); }
            if (command == "connect")
            {
                port.reset();
                const auto id = request.getProperty ("id", "").toString();
                for (const auto& device : juce::MidiOutput::getAvailableDevices())
                    if (matches (device.name) && device.identifier == id)
                    {
                        port = juce::MidiOutput::openDevice (id);
                        break;
                    }
                return status (port ? "" : "Cannot open FLOW 8. Close other MIDI controllers and refresh.");
            }
            if (!port) return status ("Connect the FLOW 8 MIDI output first.");
            if (command != "send" || !request.hasProperty ("cc") || !request.hasProperty ("value"))
                return status ("Invalid mixer request.");
            const int channel = request.getProperty ("channel", -1);
            const int cc = request.getProperty ("cc", -99);
            const int value = request.getProperty ("value", -1);
            const auto msg = message (channel, cc, value, (bool) request.getProperty ("confirmed", false));
            if (!msg) return status ("Unsupported mixer setting.");
            if (!port->sendMessageNow (*msg))
            {
                port.reset();
                return status ("MIDI send failed. Check the USB connection.");
            }
            auto* reply = new juce::DynamicObject();
            reply->setProperty ("channel", channel);
            reply->setProperty ("cc", cc);
            reply->setProperty ("value", value);
            return juce::var (reply);
        }

        bool connected() const { return port != nullptr; }

        juce::var status (juce::String error = {})
        {
            juce::Array<juce::var> devices;
            bool found = false;
            for (const auto& device : juce::MidiOutput::getAvailableDevices())
            {
                if (!matches (device.name)) continue;
                auto* item = new juce::DynamicObject();
                item->setProperty ("name", device.name);
                item->setProperty ("id", device.identifier);
                devices.add (juce::var (item));
                if (port && port->getIdentifier() == device.identifier) found = true;
            }
            if (port && !found)
            {
                port.reset();
                error = "FLOW 8 disconnected. Reconnect the USB cable and refresh.";
            }
            auto* reply = new juce::DynamicObject();
            reply->setProperty ("devices", juce::var (devices));
            reply->setProperty ("connected", port ? port->getIdentifier() : juce::String());
            reply->setProperty ("error", error);
            return juce::var (reply);
        }
    private:
        std::unique_ptr<juce::MidiOutput> port;
    };
}
