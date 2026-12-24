#include "AppEngine.h"

namespace
{
    using IO = juce::AudioProcessorGraph::AudioGraphIOProcessor;

    std::unique_ptr<juce::PropertiesFile> openSettingsFile()
    {
        juce::PropertiesFile::Options options;
        options.applicationName = StorageNames::settingsFile;
        options.filenameSuffix = ".settings";
        options.folderName = StorageNames::dataFolder;
        options.osxLibrarySubFolder = "Application Support";
        options.storageFormat = juce::PropertiesFile::storeAsXML;
        return std::make_unique<juce::PropertiesFile> (options);
    }

    std::unique_ptr<juce::XmlElement> stateToXml (juce::AudioProcessor& processor, const juce::String& tag)
    {
        juce::MemoryBlock block;
        processor.getStateInformation (block);

        auto xml = std::make_unique<juce::XmlElement> (tag);
        xml->addTextElement (juce::Base64::toBase64 (block.getData(), block.getSize()));
        return xml;
    }

    void stateFromXml (juce::AudioProcessor& processor, const juce::XmlElement* xml)
    {
        if (xml == nullptr)
            return;

        juce::MemoryOutputStream out;

        if (juce::Base64::convertFromBase64 (out, xml->getAllSubText().trim()) && out.getDataSize() > 0)
            processor.setStateInformation (out.getData(), (int) out.getDataSize());
    }
}

//==============================================================================
AppEngine::AppEngine()
{
    juce::addDefaultFormatsToManager (formatManager);

    inputNode  = graph.addNode (std::make_unique<IO> (IO::audioInputNode));
    outputNode = graph.addNode (std::make_unique<IO> (IO::audioOutputNode));

    auto tabProcessor = std::make_unique<OverwoundProcessor>();
    tab = tabProcessor.get();
    tab->setRunningInApp (true);
    tabNode = graph.addNode (std::move (tabProcessor));

    settings = openSettingsFile();
    restoreSettings();

    player.setProcessor (&graph);
    deviceManager.addAudioCallback (&player);
    deviceManager.addChangeListener (this);

    rebuildConnections();
}

AppEngine::~AppEngine()
{
    deviceManager.removeChangeListener (this);
    deviceManager.removeAudioCallback (&player);
    player.setProcessor (nullptr);
    deviceManager.closeAudioDevice();
    graph.clear();
}

//==============================================================================
void AppEngine::restoreSettings()
{
    const auto savedDevice = settings->getXmlValue ("audioDevice");

    // Ask for plenty of inputs so any single input (e.g. the FLOW 8's 6R) can be
    // picked in Audio setup; JUCE opens only the channels that are switched on.
    const auto error = deviceManager.initialise (32, 2, savedDevice.get(), true);

    if (error.isNotEmpty())
    {
        DBG ("Audio device: " << error);
    }

    // First run: prefer ASIO (low latency with the FLOW 8 driver) when available.
    if (savedDevice == nullptr)
    {
        for (auto* type : deviceManager.getAvailableDeviceTypes())
        {
            if (type->getTypeName() == "ASIO")
            {
                type->scanForDevices();

                if (type->getDeviceNames (true).size() > 0 || type->getDeviceNames (false).size() > 0)
                    deviceManager.setCurrentAudioDeviceType ("ASIO", true);

                break;
            }
        }
    }

    // Tab and practice session (score, loops, speed, backing track).
    if (const auto tabXml = settings->getXmlValue ("tabState"))
        stateFromXml (*tab, tabXml.get());

    // The app always uses the built-in practice player: there is no host transport.
    {
        const auto s = tab->getSession();
        OverwoundProcessor::ViewSettings v;
        v.startBar = s.startBar;
        v.trackIndex = s.trackIndex;
        v.zoom = s.zoom;
        v.staveProfile = s.staveProfile;
        v.loopFromBar = s.loopFromBar;
        v.loopToBar = s.loopToBar;
        v.loopEnabled = s.loopEnabled;
        v.mode = "practice";
        v.audioOffset = s.audioOffset;
        v.speed = s.speed;
        v.volume = s.volume;
        v.inputGain = s.inputGain;
        v.masterGain = s.masterGain;
        v.inputMute = s.inputMute;
        v.backingMute = s.backingMute;
        v.synthGain = s.synthGain;
        v.synthMute = s.synthMute;
        v.trackMix = s.trackMix;
        v.youtubeId = s.youtubeId;
        v.videoOffset = s.videoOffset;
        v.videoSync = s.videoSync;
        tab->setViewSettings (v);
    }

    // Amp plugin and its settings.
    if (const auto ampXml = settings->getXmlValue ("amp"))
    {
        juce::PluginDescription description;

        if (auto* descXml = ampXml->getChildByName ("PLUGIN"); descXml != nullptr && description.loadFromXml (*descXml))
        {
            juce::String loadError;

            if (loadAmp (description, loadError))
            {
                stateFromXml (*getAmp(), ampXml->getChildByName ("State"));
                setAmpBypassed (ampXml->getBoolAttribute ("bypassed", false));
            }
            else
            {
                DBG ("Amp: " << loadError);
            }
        }
    }
}

void AppEngine::saveSettings()
{
    if (const auto deviceXml = deviceManager.createStateXml())
        settings->setValue ("audioDevice", deviceXml.get());

    if (const auto tabXml = stateToXml (*tab, "Tab"))
        settings->setValue ("tabState", tabXml.get());

    if (auto* amp = getAmp())
    {
        juce::XmlElement ampXml ("Amp");
        ampXml.setAttribute ("bypassed", isAmpBypassed());

        if (auto descXml = amp->getPluginDescription().createXml())
            ampXml.addChildElement (descXml.release());

        ampXml.addChildElement (stateToXml (*amp, "State").release());
        settings->setValue ("amp", &ampXml);
    }
    else
    {
        settings->removeValue ("amp");
    }

    settings->saveIfNeeded();
}

//==============================================================================
bool AppEngine::loadAmpFromFile (const juce::File& file, juce::String& error)
{
    juce::OwnedArray<juce::PluginDescription> types;

    for (auto* format : formatManager.getFormats())
        if (format->fileMightContainThisPluginType (file.getFullPathName()))
            format->findAllTypesForFile (types, file.getFullPathName());

    if (types.isEmpty())
    {
        error = "No VST3 plug-in was found in " + file.getFileName() + ".";
        return false;
    }

    return loadAmp (*types.getFirst(), error);
}

bool AppEngine::loadAmp (const juce::PluginDescription& description, juce::String& error)
{
    double sampleRate = 48000.0;
    int blockSize = 512;

    if (auto* device = deviceManager.getCurrentAudioDevice())
    {
        sampleRate = device->getCurrentSampleRate();
        blockSize = device->getCurrentBufferSizeSamples();
    }

    auto instance = formatManager.createPluginInstance (description, sampleRate, blockSize, error);

    if (instance == nullptr)
    {
        if (error.isEmpty())
            error = "Could not load " + description.name + ".";

        return false;
    }

    chooseAmpLayout (*instance);

    if (ampNode != nullptr)
        removeAmp();

    ampNode = graph.addNode (std::move (instance));
    rebuildConnections();

    if (onAmpChanged != nullptr)
        onAmpChanged();

    return true;
}

void AppEngine::removeAmp()
{
    if (ampNode == nullptr)
        return;

    // Let the UI close the amp's editor window before the plug-in goes away.
    auto node = ampNode;
    ampNode = nullptr;

    if (onAmpChanged != nullptr)
        onAmpChanged();

    graph.removeNode (node.get());
    rebuildConnections();
}

juce::AudioPluginInstance* AppEngine::getAmp() const noexcept
{
    return ampNode != nullptr ? dynamic_cast<juce::AudioPluginInstance*> (ampNode->getProcessor()) : nullptr;
}

void AppEngine::setAmpBypassed (bool shouldBypass)
{
    if (ampNode != nullptr)
        ampNode->setBypassed (shouldBypass);
}

bool AppEngine::isAmpBypassed() const noexcept
{
    return ampNode != nullptr && ampNode->isBypassed();
}

void AppEngine::chooseAmpLayout (juce::AudioPluginInstance& amp)
{
    // A guitar amp sim takes one input. Prefer mono in / stereo out, then
    // stereo / stereo, and otherwise keep the plug-in's own default.
    using Set = juce::AudioChannelSet;

    for (const auto& [in, out] : { std::pair { Set::mono(), Set::stereo() },
                                   std::pair { Set::stereo(), Set::stereo() },
                                   std::pair { Set::mono(), Set::mono() } })
    {
        auto layout = amp.getBusesLayout();

        if (layout.inputBuses.isEmpty() || layout.outputBuses.isEmpty())
            return;

        layout.getChannelSet (true, 0) = in;
        layout.getChannelSet (false, 0) = out;

        if (amp.checkBusesLayoutSupported (layout) && amp.setBusesLayout (layout))
            return;
    }
}

//==============================================================================
void AppEngine::changeListenerCallback (juce::ChangeBroadcaster*)
{
    // The audio device (or its channels) changed: the graph's I/O nodes now have
    // different channel counts, so wire everything up again.
    rebuildConnections();
}

void AppEngine::rebuildConnections()
{
    for (const auto& c : graph.getConnections())
        graph.removeConnection (c);

    const auto numIns  = inputNode->getProcessor()->getTotalNumOutputChannels();
    const auto numOuts = outputNode->getProcessor()->getTotalNumInputChannels();

    using Connection = juce::AudioProcessorGraph::Connection;

    // Where the tab processor's input comes from: the amp if there is one, else the raw input.
    auto source = inputNode;
    auto numSourceChannels = numIns;

    if (ampNode != nullptr && numIns > 0)
    {
        const auto ampIns = ampNode->getProcessor()->getTotalNumInputChannels();

        // The guitar is the first enabled input channel; extra amp inputs get the
        // matching device channel when there is one.
        for (int ch = 0; ch < ampIns; ++ch)
            graph.addConnection (Connection { { inputNode->nodeID, ch < numIns ? ch : 0 },
                                              { ampNode->nodeID, ch } });

        source = ampNode;
        numSourceChannels = ampNode->getProcessor()->getTotalNumOutputChannels();
    }

    const auto tabIns = tabNode->getProcessor()->getTotalNumInputChannels();

    if (numSourceChannels > 0)
        for (int ch = 0; ch < tabIns; ++ch)
            graph.addConnection (Connection { { source->nodeID, ch < numSourceChannels ? ch : 0 },
                                              { tabNode->nodeID, ch } });

    const auto tabOuts = tabNode->getProcessor()->getTotalNumOutputChannels();

    for (int ch = 0; ch < juce::jmin (tabOuts, numOuts); ++ch)
        graph.addConnection (Connection { { tabNode->nodeID, ch }, { outputNode->nodeID, ch } });

    // A mono output device still gets the left channel.
    if (numOuts == 1 && tabOuts > 1)
        graph.addConnection (Connection { { tabNode->nodeID, 1 }, { outputNode->nodeID, 0 } });
}
