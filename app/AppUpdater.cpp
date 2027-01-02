#include "AppUpdater.h"

#if JUCE_WINDOWS
#include <juce_cryptography/juce_cryptography.h>
#include <array>
#include <optional>
#include <windows.h>

namespace
{
    constexpr auto latest = "https://api.github.com/repos/joeyf116/studio-pro-plugin/releases/latest";
    constexpr auto downloads = "https://github.com/joeyf116/studio-pro-plugin/releases/download/v";
    using Version = std::array<int, 3>;

    std::optional<Version> parseVersion (const juce::String& value)
    {
        const auto parts = juce::StringArray::fromTokens (value, ".", "");
        if (parts.size() != 3)
            return {};

        Version result {};
        for (int i = 0; i < 3; ++i)
        {
            const auto part = parts[i];
            if (part.isEmpty() || part.length() > 8 || ! part.containsOnly ("0123456789")
                || juce::String (part.getIntValue()) != part)
                return {};

            result[(size_t) i] = part.getIntValue();
        }
        return result;
    }

    juce::String setupName (const juce::String& version)
    {
        return "Overwound-Setup-" + version + "-x64.exe";
    }
}

AppUpdater::AppUpdater() : Thread ("Overwound updates") {}

AppUpdater::~AppUpdater()
{
    stopTimer();
    signalThreadShouldExit();
    if (request != nullptr)
        request->cancel();
    waitForThreadToExit (-1);
    if (installer != juce::File{})
        installer.deleteFile();
}

void AppUpdater::check (bool automatic)
{
    if (busy())
        return;

    quiet = automatic;
    version.clear();
    startRequest (latest, false);
}

void AppUpdater::startRequest (const juce::String& url, bool download)
{
    downloading = download;
    cancelled = false;
    error.clear();
    request = std::make_unique<juce::WebInputStream> (juce::URL (url), false);
    request->withConnectionTimeout (15000).withNumRedirectsToFollow (download ? 4 : 0)
            .withExtraHeaders ("User-Agent: Overwound/" JUCE_APPLICATION_VERSION_STRING "\r\n");
    if (! startThread())
    {
        if (! quiet) showMessage ("Could not start the update check.");
        return;
    }
    startTimer (150);
    if (! quiet)
    {
        dialog = juce::AlertWindow::showScopedAsync (juce::MessageBoxOptions()
            .withTitle ("Overwound updates")
            .withMessage (download ? "Downloading and verifying Overwound " + version + "..." : juce::String ("Checking for updates..."))
            .withButton ("Cancel", 0), [this] (int)
            {
                cancelled = true;
                request->cancel();
            });
    }
}

void AppUpdater::run()
{
    error = "Could not contact GitHub. Check your connection and try again.";
    if (! request->connect (nullptr) || request->getStatusCode() != 200)
        return;

    const auto limit = downloading ? expectedSize : 1024 * 1024;
    juce::MemoryBlock data;
    request->readIntoMemoryBlock (data, limit + 1);
    if (threadShouldExit())
        return;

    if (! downloading)
    {
        if (data.getSize() <= (size_t) limit)
            readRelease (data);
        return;
    }

    error = "The installer was incomplete or failed verification. Nothing was installed.";
    if (data.getSize() != (size_t) expectedSize || juce::SHA256 (data).toHexString() != digest)
        return;

    installer = juce::File::getSpecialLocation (juce::File::tempDirectory)
                    .getChildFile ("Overwound-" + juce::Uuid().toString() + ".exe");
    if (installer.replaceWithData (data.getData(), data.getSize()))
        error.clear();
}

void AppUpdater::readRelease (const juce::MemoryBlock& data)
{
    error = "GitHub did not return a valid stable release.";
    const auto release = juce::JSON::parse (data.toString());
    const auto tag = release.getProperty ("tag_name", "").toString();
    const auto current = parseVersion (JUCE_APPLICATION_VERSION_STRING);
    const auto next = parseVersion (tag.substring (1));
    if (! tag.startsWithChar ('v') || ! current || ! next || (bool) release.getProperty ("draft", true)
        || (bool) release.getProperty ("prerelease", true))
        return;
    if (*next <= *current)
    {
        error.clear();
        return;
    }

    error = "The Windows installer is not ready or has no valid checksum. Try again later.";
    const auto assets = release.getProperty ("assets", {});
    if (const auto* list = assets.getArray())
        for (const auto& asset : *list)
        {
            if (asset.getProperty ("name", "").toString() != setupName (tag.substring (1)))
                continue;

            const auto hash = asset.getProperty ("digest", "").toString();
            const auto size = (juce::int64) asset.getProperty ("size", 0);
            if (! hash.startsWith ("sha256:") || hash.length() != 71
                || ! hash.substring (7).containsOnly ("0123456789abcdef") || size <= 0 || size > 128 * 1024 * 1024)
                return;

            version = tag.substring (1);
            expectedSize = (int) size;
            digest = hash.substring (7);
            error.clear();
            return;
        }
}

void AppUpdater::showMessage (const juce::String& message)
{
    dialog = juce::AlertWindow::showScopedAsync (juce::MessageBoxOptions()
        .withTitle ("Overwound updates").withMessage (message).withButton ("OK", 0), [] (int) {});
}

void AppUpdater::timerCallback()
{
    if (isThreadRunning())
        return;

    stopTimer();
    dialog.close();
    if (cancelled || error.isNotEmpty())
    {
        if (installer != juce::File{})
        {
            installer.deleteFile();
            installer = juce::File{};
        }
        if (! cancelled && ! quiet) showMessage (error);
        return;
    }

    if (downloading)
    {
        // Keep other writers from changing the verified file during the Windows elevation prompt.
        auto handle = CreateFileW (installer.getFullPathName().toWideCharPointer(), GENERIC_READ,
                                   FILE_SHARE_READ, nullptr, OPEN_EXISTING, FILE_ATTRIBUTE_NORMAL, nullptr);
        const bool verified = handle != INVALID_HANDLE_VALUE && juce::SHA256 (installer).toHexString() == digest;
        const bool launched = verified && installer.startAsProcess ("/SILENT /NORESTART /NOCLOSEAPPLICATIONS /OVERWOUNDRELAUNCH=1");
        if (handle != INVALID_HANDLE_VALUE)
            CloseHandle (handle);
        if (launched)
        {
            installer = juce::File{}; // Setup must outlive this process.
            juce::JUCEApplication::getInstance()->systemRequestedQuit();
        }
        else
        {
            installer.deleteFile();
            installer = juce::File{};
            showMessage (verified ? "Installation was cancelled or could not start. Your current version is unchanged."
                                  : "The installer failed verification. Nothing was installed.");
        }
        return;
    }

    if (version.isEmpty())
    {
        if (! quiet) showMessage ("Overwound " JUCE_APPLICATION_VERSION_STRING " is up to date.");
        return;
    }

    awaitingChoice = true;
    dialog = juce::AlertWindow::showScopedAsync (juce::MessageBoxOptions()
        .withTitle ("Overwound " + version + " is available")
        .withMessage ("Save any recordings and close your DAW first. Windows will ask for approval. Overwound will close, update the app and VST3, then reopen automatically.")
        .withButton ("Update and reopen", 1).withButton ("Later", 0), [this] (int result)
        {
            awaitingChoice = false;
            if (result == 1)
            {
                quiet = false;
                startRequest (downloads + version + "/" + setupName (version), true);
            }
        });
}
#endif
