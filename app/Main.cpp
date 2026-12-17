#include "MainComponent.h"

//==============================================================================
class StudioProTabPracticeApp final : public juce::JUCEApplication
{
public:
    const juce::String getApplicationName() override       { return "StudioProTab Practice"; }
    const juce::String getApplicationVersion() override    { return JUCE_APPLICATION_VERSION_STRING; }
    bool moreThanOneInstanceAllowed() override             { return false; }

    void initialise (const juce::String&) override
    {
        engine = std::make_unique<AppEngine>();
        mainWindow = std::make_unique<MainWindow> (getApplicationName(), *engine);
    }

    void shutdown() override
    {
        if (engine != nullptr)
            engine->saveSettings();

        mainWindow = nullptr;   // closes the tab and amp windows first
        engine = nullptr;
    }

    void systemRequestedQuit() override                    { quit(); }
    void anotherInstanceStarted (const juce::String&) override {}

private:
    class MainWindow final : public juce::DocumentWindow
    {
    public:
        MainWindow (const juce::String& name, AppEngine& engine)
            : DocumentWindow (name,
                              juce::Colour (0xff1e1f22),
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

    std::unique_ptr<AppEngine> engine;
    std::unique_ptr<MainWindow> mainWindow;
};

START_JUCE_APPLICATION (StudioProTabPracticeApp)
