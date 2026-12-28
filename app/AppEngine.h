#pragma once

#include <juce_audio_utils/juce_audio_utils.h>
#include "PluginProcessor.h"

//==============================================================================
/** The practice app's audio engine.

    Signal path (an AudioProcessorGraph driven by the audio device):

        audio input (e.g. Quantum ES 2 instrument input 1 over ASIO)
            -> amp sim plugin (VST3, optional)
            -> OverwoundProcessor (adds the practice player's backing track)
            -> audio output

    The OverwoundProcessor is the same class the VST3 plugin uses, so the
    tab, practice player, loops and speed control behave exactly as in the
    plugin's practice mode. Here it simply has no host playhead.

    All methods are called on the message thread.
*/
class AppEngine final : private juce::ChangeListener, private juce::Timer
{
public:
    AppEngine();
    ~AppEngine() override;

    juce::AudioDeviceManager& getDeviceManager() noexcept   { return deviceManager; }
    OverwoundProcessor& getTabProcessor() noexcept       { return *tab; }

    //==========================================================================
    // Amp sim
    /** Loads the first plugin found in a .vst3 file (or bundle folder). */
    bool loadAmpFromFile (const juce::File& file, juce::String& error);
    bool loadAmp (const juce::PluginDescription& description, juce::String& error);
    void removeAmp();

    juce::AudioPluginInstance* getAmp() const noexcept;
    bool hasAmp() const noexcept                            { return getAmp() != nullptr; }

    void setAmpBypassed (bool shouldBypass);
    bool isAmpBypassed() const noexcept;

    /** Called after the amp is loaded or removed (e.g. to close its window). */
    std::function<void()> onAmpChanged;
    std::function<void()> closeAmpEditor;
    juce::AudioPluginInstance* ampForEditor() const noexcept;

    //==========================================================================
    // Settings: audio device, amp plugin + its state, tab/practice session.
    void saveSettings();
    bool checksForUpdates() const { return settings->getBoolValue ("checkForUpdates", true); }
    void setChecksForUpdates (bool enabled) { settings->setValue ("checkForUpdates", enabled); }

private:
    void changeListenerCallback (juce::ChangeBroadcaster*) override;
    void restoreSettings();
    juce::var handleAmpCues (const juce::String&, const juce::var&);
    juce::String armCues (const juce::var&);
    void disarmCues();
    void retire (juce::AudioProcessorGraph::Node::Ptr);
    void timerCallback() override;
    std::vector<juce::AudioProcessorGraph::Node::Ptr> retiring;
    juce::String cueSong;
    std::unique_ptr<juce::XmlElement> cues, previousCues;
    juce::String editingTone;
    juce::String editTone (const juce::String&);
    juce::AudioProcessorGraph::Node::Ptr rackNode;
    void rebuildConnections();
    static void chooseAmpLayout (juce::AudioPluginInstance&);

    juce::AudioDeviceManager deviceManager;
    juce::AudioPluginFormatManager formatManager;
    juce::AudioProcessorGraph graph;
    juce::AudioProcessorPlayer player;

    juce::AudioProcessorGraph::Node::Ptr inputNode, outputNode, tabNode, ampNode;
    OverwoundProcessor* tab = nullptr;   // owned by tabNode

    std::unique_ptr<juce::PropertiesFile> settings;

    JUCE_DECLARE_NON_COPYABLE_WITH_LEAK_DETECTOR (AppEngine)
};
