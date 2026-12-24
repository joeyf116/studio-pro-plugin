#include "MainComponent.h"

//==============================================================================
class OverwoundApplication final : public juce::JUCEApplication
{
public:
    const juce::String getApplicationName() override       { return JUCE_APPLICATION_NAME_STRING; }
    const juce::String getApplicationVersion() override    { return JUCE_APPLICATION_VERSION_STRING; }
    bool moreThanOneInstanceAllowed() override             { return false; }

    void initialise (const juce::String&) override
    {
        // Look for the native parts (menu bar, dialogs, Audio setup).
        lookAndFeel.setColourScheme ({ juce::Colour (0xff141312),    // window background
                                       juce::Colour (0xff201e1d),    // widget background
                                       juce::Colour (0xff201e1d),    // menu background
                                       juce::Colour (0xff93877f),    // outline
                                       juce::Colour (0xfffaf6ef),    // text
                                       juce::Colour (0xff302c29),    // default fill
                                       juce::Colour (0xff1e0e08),    // highlighted text
                                       juce::Colour (0xffe8692c),    // highlighted fill (copper)
                                       juce::Colour (0xfffaf6ef) }); // menu text
        juce::LookAndFeel::setDefaultLookAndFeel (&lookAndFeel);

        engine = std::make_unique<AppEngine>();
        mainWindow = std::make_unique<MainWindow> (getApplicationName(), *engine);
    }

    void shutdown() override
    {
        if (engine != nullptr)
            engine->saveSettings();

        mainWindow = nullptr;   // closes the tab and amp windows first
        engine = nullptr;
        juce::LookAndFeel::setDefaultLookAndFeel (nullptr);
    }

    void systemRequestedQuit() override                    { quit(); }
    void anotherInstanceStarted (const juce::String&) override {}

private:
    class MainWindow final : public juce::DocumentWindow
    {
    public:
        MainWindow (const juce::String& name, AppEngine& engine)
            : DocumentWindow (name,
                              juce::Colour (0xff141312),
                              juce::DocumentWindow::allButtons)
        {
            setUsingNativeTitleBar (true);
            setContentOwned (new MainComponent (engine), true);
            setResizable (true, true);
            setResizeLimits (640, 420, 8000, 6000);
            centreWithSize (getWidth(), getHeight());
            setVisible (true);
        }

        void closeButtonPressed() override
        {
            juce::JUCEApplication::getInstance()->systemRequestedQuit();
        }
    };

    juce::LookAndFeel_V4 lookAndFeel;
    std::unique_ptr<AppEngine> engine;
    std::unique_ptr<MainWindow> mainWindow;
};

START_JUCE_APPLICATION (OverwoundApplication)
