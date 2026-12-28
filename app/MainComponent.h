#pragma once

#include "AppEngine.h"
#include "AppUpdater.h"

//==============================================================================
/** The practice app's main window content: a menu bar for Audio setup and the
    amp, above the same tab UI (OverwoundEditor) the VST3 plugin shows. */
class MainComponent final : public juce::Component,
                            public juce::MenuBarModel, private juce::ChangeListener
{
public:
    explicit MainComponent (AppEngine&);
    ~MainComponent() override;

    void resized() override;

    // MenuBarModel
    juce::StringArray getMenuBarNames() override;
    juce::PopupMenu getMenuForIndex (int index, const juce::String& name) override;
    void menuItemSelected (int itemId, int topLevelMenuIndex) override;

    void showAudioSetup();
    void chooseAmp();
    void showAmpWindow();

private:
    class AmpWindow;

    void closeAmpWindow();
    void changeListenerCallback (juce::ChangeBroadcaster*) override;
    juce::var audioInterface (const juce::String&);

    AppEngine& engine;
   #if JUCE_WINDOWS
    AppUpdater updater;
   #endif
    juce::MenuBarComponent menuBar;
    std::unique_ptr<juce::AudioProcessorEditor> tabEditor;
    std::unique_ptr<AmpWindow> ampWindow;
    std::unique_ptr<juce::FileChooser> chooser;

    JUCE_DECLARE_NON_COPYABLE_WITH_LEAK_DETECTOR (MainComponent)
};
