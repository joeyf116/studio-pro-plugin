#pragma once

#include <juce_gui_basics/juce_gui_basics.h>

#if JUCE_WINDOWS
/** Windows standalone only. All dialogs and installer launches run on the message thread. */
class AppUpdater final : private juce::Thread, private juce::Timer
{
public:
    AppUpdater();
    ~AppUpdater() override;
    void check (bool automatic);
    bool busy() const { return isTimerRunning() || awaitingChoice; }

private:
    void run() override;
    void timerCallback() override;
    void startRequest (const juce::String& url, bool download);
    void readRelease (const juce::MemoryBlock&);
    void showMessage (const juce::String&);

    std::unique_ptr<juce::WebInputStream> request;
    juce::ScopedMessageBox dialog;
    juce::String version, digest, error;
    int expectedSize = 0;
    juce::File installer;
    bool quiet = false, downloading = false, awaitingChoice = false, cancelled = false;
};
#endif
