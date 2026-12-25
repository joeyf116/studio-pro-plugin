#include "MainComponent.h"
#include "PluginEditor.h"

namespace
{
    enum MenuIds
    {
        audioSetup = 1,
        quit,
        chooseAmpPlugin,
        showAmp,
        bypassAmp,
        removeAmpPlugin,
        checkUpdates,
        automaticUpdates,
        flowMixer,
    };

    juce::File getDefaultVst3Folder()
    {
       #if JUCE_WINDOWS
        return juce::File::getSpecialLocation (juce::File::globalApplicationsDirectory)
                   .getChildFile ("Common Files").getChildFile ("VST3");
       #else
        return juce::File::getSpecialLocation (juce::File::userHomeDirectory);
       #endif
    }
}

//==============================================================================
/** The amp plug-in's own editor in a separate window. Closing it only hides it. */
class MainComponent::AmpWindow final : public juce::DocumentWindow
{
public:
    explicit AmpWindow (juce::AudioPluginInstance& amp)
        : DocumentWindow ("Overwound - " + amp.getName(),
                          juce::LookAndFeel::getDefaultLookAndFeel().findColour (juce::ResizableWindow::backgroundColourId),
                          juce::DocumentWindow::minimiseButton | juce::DocumentWindow::closeButton)
    {
        setUsingNativeTitleBar (true);

        juce::AudioProcessorEditor* editor = amp.createEditorAndMakeActive();

        if (editor == nullptr)
            editor = new juce::GenericAudioProcessorEditor (amp);

        setContentOwned (editor, true);
        setResizable (editor->isResizable(), false);
        centreWithSize (getWidth(), getHeight());
    }

    ~AmpWindow() override
    {
        clearContentComponent();
    }

    void closeButtonPressed() override   { setVisible (false); }
};

//==============================================================================
MainComponent::MainComponent (AppEngine& e)
    : engine (e)
{
    menuBar.setModel (this);
    addAndMakeVisible (menuBar);

    tabEditor.reset (engine.getTabProcessor().createEditorAndMakeActive());

    if (tabEditor != nullptr)
        addAndMakeVisible (*tabEditor);

    engine.getTabProcessor().openAmpWindow = [this] (bool change)
    {
        if (change || ! engine.hasAmp()) chooseAmp();
        else showAmpWindow();
    };

    engine.onAmpChanged = [this]
    {
        closeAmpWindow();
        if (auto* editor = dynamic_cast<OverwoundEditor*> (tabEditor.get()))
            editor->sendAmpCues();
        menuItemsChanged();
    };

    setSize (1280, 800);
   #if JUCE_WINDOWS
    if (engine.checksForUpdates())
        updater.check (true);
   #endif
}

MainComponent::~MainComponent()
{
    engine.getTabProcessor().openAmpWindow = nullptr;
    engine.onAmpChanged = nullptr;
    closeAmpWindow();
    menuBar.setModel (nullptr);

    if (tabEditor != nullptr)
        engine.getTabProcessor().editorBeingDeleted (tabEditor.get());

    tabEditor = nullptr;
}

void MainComponent::resized()
{
    auto area = getLocalBounds();
    menuBar.setBounds (area.removeFromTop (juce::LookAndFeel::getDefaultLookAndFeel().getDefaultMenuBarHeight()));

    if (tabEditor != nullptr)
        tabEditor->setBounds (area);
}

//==============================================================================
juce::StringArray MainComponent::getMenuBarNames()
{
    return { "Audio", "Amp", "Help" };
}

juce::PopupMenu MainComponent::getMenuForIndex (int index, const juce::String&)
{
    juce::PopupMenu menu;

    if (index == 0)
    {
        menu.addItem (audioSetup, "Audio setup...");
        menu.addItem (flowMixer, "FLOW 8 mixer...");
        menu.addSeparator();
        menu.addItem (quit, "Quit");
    }
    else if (index == 1)
    {
        const auto hasAmp = engine.hasAmp();
        menu.addItem (chooseAmpPlugin, hasAmp ? "Change amp plug-in..." : "Choose amp plug-in...");
        menu.addItem (showAmp, hasAmp ? "Show " + engine.getAmp()->getName() : juce::String ("Show amp"), hasAmp);
        menu.addItem (bypassAmp, "Bypass amp", hasAmp, engine.isAmpBypassed());
        menu.addSeparator();
        menu.addItem (removeAmpPlugin, "Remove amp", hasAmp);
    }

    else if (index == 2)
    {
        menu.addItem (-1, "Overwound " JUCE_APPLICATION_VERSION_STRING, false);
       #if JUCE_WINDOWS
        menu.addItem (checkUpdates, updater.busy() ? "Checking for updates..." : "Check for updates...", ! updater.busy());
        menu.addItem (automaticUpdates, "Check at startup", true, engine.checksForUpdates());
       #else
        menu.addItem (checkUpdates, "View releases...");
       #endif
    }

    return menu;
}

void MainComponent::menuItemSelected (int itemId, int)
{
    switch (itemId)
    {
       #if JUCE_WINDOWS
        case checkUpdates: updater.check (false); break;
        case automaticUpdates: engine.setChecksForUpdates (! engine.checksForUpdates()); menuItemsChanged(); break;
       #else
        case checkUpdates: juce::URL ("https://github.com/joeyf116/studio-pro-plugin/releases/latest").launchInDefaultBrowser(); break;
       #endif
        case flowMixer:
            if (auto* editor = dynamic_cast<OverwoundEditor*> (tabEditor.get()))
                editor->openFlowMixer();
            break;
        case audioSetup:      showAudioSetup(); break;
        case quit:            juce::JUCEApplication::getInstance()->systemRequestedQuit(); break;
        case chooseAmpPlugin: chooseAmp(); break;
        case showAmp:         showAmpWindow(); break;
        case bypassAmp:
            engine.setAmpBypassed (! engine.isAmpBypassed());
            if (auto* editor = dynamic_cast<OverwoundEditor*> (tabEditor.get()))
                editor->sendAmpCues();
            menuItemsChanged();
            break;
        case removeAmpPlugin: engine.removeAmp(); engine.saveSettings(); break;
        default: break;
    }
}

//==============================================================================
void MainComponent::showAudioSetup()
{
    // Inputs listed one by one (not as stereo pairs), so a single guitar input
    // such as the FLOW 8's 6R can be switched on by itself.
    auto selector = std::make_unique<juce::AudioDeviceSelectorComponent> (engine.getDeviceManager(),
                                                                         1, 32,   // inputs
                                                                         2, 2,    // outputs
                                                                         false, false,
                                                                         false, false);
    selector->setSize (560, 520);

    juce::DialogWindow::LaunchOptions options;
    options.content.setOwned (selector.release());
    options.dialogTitle = "Audio setup";
    options.componentToCentreAround = this;
    options.escapeKeyTriggersCloseButton = true;
    options.useNativeTitleBar = true;
    options.resizable = false;

    if (auto* window = options.launchAsync())
    {
        // Save the device choice when the dialog closes.
        struct SaveOnClose final : juce::ComponentListener
        {
            explicit SaveOnClose (AppEngine& en) : eng (en) {}
            void componentBeingDeleted (juce::Component& c) override
            {
                c.removeComponentListener (this);
                eng.saveSettings();
                delete this;
            }
            AppEngine& eng;
        };

        window->addComponentListener (new SaveOnClose (engine));
    }
}

void MainComponent::chooseAmp()
{
    chooser = std::make_unique<juce::FileChooser> ("Choose an amp plug-in (VST3)", getDefaultVst3Folder(), "*.vst3");

    const auto chooserFlags = juce::FileBrowserComponent::openMode
                     | juce::FileBrowserComponent::canSelectFiles
                     | juce::FileBrowserComponent::canSelectDirectories;   // .vst3 bundles are folders

    chooser->launchAsync (chooserFlags, [safeThis = juce::Component::SafePointer (this)] (const juce::FileChooser& fc)
    {
        if (safeThis == nullptr)
            return;

        const auto file = fc.getResult();

        if (file == juce::File{})
            return;

        juce::String error;

        if (! safeThis->engine.loadAmpFromFile (file, error))
        {
            juce::AlertWindow::showMessageBoxAsync (juce::MessageBoxIconType::WarningIcon, "Amp plug-in", error);
            return;
        }

        safeThis->engine.saveSettings();
        safeThis->showAmpWindow();
    });
}

void MainComponent::showAmpWindow()
{
    auto* amp = engine.getAmp();

    if (amp == nullptr)
        return;

    if (ampWindow == nullptr)
        ampWindow = std::make_unique<AmpWindow> (*amp);

    ampWindow->setVisible (true);
    ampWindow->toFront (true);
}

void MainComponent::closeAmpWindow()
{
    ampWindow = nullptr;
}
