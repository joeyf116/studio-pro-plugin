#include "AppEngine.h"
#include "AmpRack.h"
#include <map>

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
    tab->loopLatency = [this]
    {
        auto* device = deviceManager.getCurrentAudioDevice();
        auto amp = rackNode != nullptr ? rackNode : ampNode;
        const int latency = amp && !amp->isBypassed() ? amp->getProcessor()->getLatencySamples() : 0;
        return latency + (device ? device->getInputLatencyInSamples() + device->getOutputLatencyInSamples() : 0);
    };
    tab->ampCues = [this] (const auto& song, const auto& v) { return handleAmpCues (song, v); };
    tabNode = graph.addNode (std::move (tabProcessor));

    settings = openSettingsFile();
    tab->firstLaunch = ! settings->containsKey ("tabState");
    restoreSettings();

    player.setProcessor (&graph);
    deviceManager.addAudioCallback (&player);
    deviceManager.addChangeListener (this);

    rebuildConnections();
}

AppEngine::~AppEngine()
{
    stopTimer();
    retiring.clear();
    deviceManager.removeChangeListener (this);
    deviceManager.removeAudioCallback (&player);
    player.setProcessor (nullptr);
    deviceManager.closeAudioDevice();
    rackNode = nullptr;
    graph.clear();
}

//==============================================================================
void AppEngine::restoreSettings()
{
    const auto savedDevice = settings->getXmlValue ("audioDevice");

    // Ask for plenty of inputs so any single input (e.g. a front instrument jack) can be
    // picked in Audio setup; JUCE opens only the channels that are switched on.
    const auto error = deviceManager.initialise (32, 2, savedDevice.get(), true);

    if (error.isNotEmpty())
    {
        DBG ("Audio device: " << error);
    }

    // First run: prefer ASIO (low latency with a native interface driver) when available.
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

    disarmCues();
    // Let the UI close the amp's editor window before the plug-in goes away.
    auto node = ampNode;
    ampNode = nullptr;

    if (onAmpChanged != nullptr)
        onAmpChanged();

    retire (node);
    rebuildConnections();
}

juce::AudioPluginInstance* AppEngine::getAmp() const noexcept
{
    return ampNode != nullptr ? dynamic_cast<juce::AudioPluginInstance*> (ampNode->getProcessor()) : nullptr;
}

void AppEngine::setAmpBypassed (bool shouldBypass)
{
    disarmCues();
    if (ampNode != nullptr)
        ampNode->setBypassed (shouldBypass);
}

bool AppEngine::isAmpBypassed() const noexcept
{
    return rackNode == nullptr && ampNode != nullptr && ampNode->isBypassed();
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

    const auto activeAmp = rackNode != nullptr ? rackNode : ampNode;
    if (activeAmp != nullptr && numIns > 0)
    {
        const auto ampIns = activeAmp->getProcessor()->getTotalNumInputChannels();

        // The guitar is the first enabled input channel; extra amp inputs get the
        // matching device channel when there is one.
        for (int ch = 0; ch < ampIns; ++ch)
            graph.addConnection (Connection { { inputNode->nodeID, ch < numIns ? ch : 0 },
                                              { activeAmp->nodeID, ch } });

        source = activeAmp;
        numSourceChannels = activeAmp->getProcessor()->getTotalNumOutputChannels();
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

// Stop routing audio immediately, but keep the instances alive while pending
// VST3 notifications from loading or switching instances are dispatched.
void AppEngine::retire (juce::AudioProcessorGraph::Node::Ptr node)
{
    graph.removeNode (node.get());
    retiring.push_back (std::move (node));
    startTimer (2000);
}

void AppEngine::timerCallback()
{
    stopTimer();
    retiring.clear();
}

juce::AudioPluginInstance* AppEngine::ampForEditor() const noexcept
{
    if (editingTone.isNotEmpty() && rackNode != nullptr)
        return dynamic_cast<juce::AudioPluginInstance*> (rackNode->getProcessor());
    return getAmp();
}

// Audition a separate instance. The manual amp and the stored snapshot stay
// untouched until the player explicitly saves the edited tone.
juce::String AppEngine::editTone (const juce::String& id)
{
    auto* tone = cues->getChildByAttribute ("id", id);
    if (! tone || ! tone->hasTagName ("Tone")) return "Choose a saved tone.";
    auto* device = deviceManager.getCurrentAudioDevice();
    if (! device || ! hasAmp() || isAmpBypassed()) return "Start audio and enable the amp first.";
    auto* plugin = tone->getChildByName ("PLUGIN");
    auto* state = tone->getChildByName ("State");
    juce::PluginDescription desc;
    juce::MemoryOutputStream bytes;
    if (! plugin || ! state || ! desc.loadFromXml (*plugin) || desc.pluginFormatName != "VST3"
        || ! juce::Base64::convertFromBase64 (bytes, state->getAllSubText().trim()) || ! bytes.getDataSize())
        return "Cannot open this saved tone.";
    juce::String error;
    auto amp = formatManager.createPluginInstance (desc, device->getCurrentSampleRate(),
                                                   device->getCurrentBufferSizeSamples(), error);
    if (! amp) return error.isEmpty() ? "Cannot load " + desc.name : error;
    chooseAmpLayout (*amp);
    amp->setStateInformation (bytes.getData(), (int) bytes.getDataSize());
    if (! amp->hasEditor()) return "This amp has no editor.";
    disarmCues();
    if (closeAmpEditor) closeAmpEditor();
    rackNode = graph.addNode (std::move (amp));
    if (! rackNode) return "Cannot connect the tone.";
    editingTone = id;
    ampNode->setBypassed (true);
    rebuildConnections();
    if (tab->openAmpWindow) tab->openAmpWindow (false);
    return {};
}

void AppEngine::disarmCues()
{
    if (rackNode == nullptr) return;
    if (editingTone.isNotEmpty() && closeAmpEditor) closeAmpEditor();
    editingTone.clear();
    auto old = rackNode;
    rackNode = nullptr;
    ampNode->setBypassed (false);
    retire (old);
    rebuildConnections();
}

juce::String AppEngine::armCues (const juce::var& grid)
{
    if (! hasAmp() || isAmpBypassed()) return "Load an amp and turn bypass off first.";
    if (! grid.isArray() || grid.size() == 0) return "Open a score with bar timing first.";
    auto* device = deviceManager.getCurrentAudioDevice();
    if (! device || device->getActiveInputChannels().isZero()) return "Select a guitar input in Audio setup.";
    if (! cues->getChildByAttribute ("bar", "1")) return "Set the starting tone at bar 1.";
    const auto rate = device->getCurrentSampleRate();
    const auto block = device->getCurrentBufferSizeSamples();
    if (rate <= 0 || block <= 0) return "Start the audio device first.";
    auto rack = std::make_unique<AmpRack> ([this] { return tab->getPracticePlayer().ampScoreTime(); });
    std::map<juce::String, int> slots;
    std::map<int, int> changes;
    for (auto* tone : cues->getChildWithTagNameIterator ("Tone"))
    {
        juce::PluginDescription desc;
        auto* xml = tone->getChildByName ("PLUGIN");
        auto* state = tone->getChildByName ("State");
        if (! xml || ! desc.loadFromXml (*xml) || ! state || desc.pluginFormatName != "VST3")
            return "Invalid amp snapshot. Capture it again.";
        juce::MemoryOutputStream bytes;
        if (! juce::Base64::convertFromBase64 (bytes, state->getAllSubText().trim()) || bytes.getDataSize() == 0)
            return "Cannot read the saved amp state.";
        juce::String error;
        auto instance = formatManager.createPluginInstance (desc, rate, block, error);
        if (instance == nullptr) return "Cannot load " + desc.name + ". " + error;
        chooseAmpLayout (*instance);
        instance->setStateInformation (bytes.getData(), (int) bytes.getDataSize());
        if (! juce::isPositiveAndBelow (instance->getTotalNumInputChannels() - 1, 2)
            || ! juce::isPositiveAndBelow (instance->getTotalNumOutputChannels() - 1, 2))
            return "Amp cues require a mono or stereo effect.";
        slots.emplace (tone->getStringAttribute ("id"), (int) slots.size());
        rack->add (std::move (instance), rate, block);
    }
    for (auto* cue : cues->getChildWithTagNameIterator ("Cue"))
    {
        const auto slot = slots.find (cue->getStringAttribute ("tone"));
        if (slot == slots.end()) return "Missing tone. Capture it again.";
        changes[cue->getIntAttribute ("bar")] = slot->second;
    }
    if (changes.empty() || changes.begin()->first != 1) return "Invalid amp cues.";
    // The same printed bar may occur multiple times with different absolute times.
    int last = -1;
    for (const auto& entry : *grid.getArray())
    {
        const auto bar = (int) entry.getProperty ("bar", 0);
        if (bar < 1) return "Invalid score bar.";
        const auto current = std::prev (changes.upper_bound (bar))->second;
        if (current != last && ! rack->schedule.add ((double) entry.getProperty ("seconds", -1), current))
            return "Invalid bar timing. Reload the score.";
        last = current;
    }
    rackNode = graph.addNode (std::move (rack));
    if (rackNode == nullptr) return "Could not connect the amp rack.";
    ampNode->setBypassed (true);
    rebuildConnections();
    return {};
}

juce::var AppEngine::handleAmpCues (const juce::String& song, const juce::var& request)
{
    const auto folder = juce::File::getSpecialLocation (juce::File::userApplicationDataDirectory)
                            .getChildFile (StorageNames::dataFolder).getChildFile ("AmpCues");
    const auto file = folder.getChildFile (song + ".xml");
    if (! cues || song != cueSong)
    {
        disarmCues();
        previousCues.reset();
        cueSong = song;
        cues = song.isNotEmpty() ? juce::XmlDocument::parse (file) : nullptr;
        if (! cues) cues = std::make_unique<juce::XmlElement> ("AmpCues");
    }
    const auto cmd = request.getProperty ("cmd", "").toString();
    const auto bar = (int) request.getProperty ("bar", 0);
    const auto apply = [&]() -> juce::String
    {
        if (cmd.isEmpty() || cmd == "status") return {};
        if (song.isEmpty() || request.getProperty ("song", "").toString() != song)
            return "The tab changed. Try again.";
        if (cmd == "off") { disarmCues(); return {}; }
        if (tab->getPracticePlayer().getState().isPlaying) return "Pause to change presets.";
        auto id = request.getProperty ("tone", "").toString();
        if (editingTone.isNotEmpty() && cmd != "save") return "Save or cancel your tone edit first.";
        if (cmd == "edit") return editTone (id);
        if (rackNode != nullptr && cmd != "save") return "Turn off switching to edit bars.";
        if (cmd == "arm") return armCues (request.getProperty ("grid", {}));
        auto commit = [this, &folder, &file] (std::unique_ptr<juce::XmlElement> updated) -> juce::String
        {
            if (folder.createDirectory().failed() || ! updated->writeTo (file)) return "Unable to save presets.";
            previousCues = std::move (cues);
            cues = std::move (updated);
            return {};
        };
        if (cmd == "undo")
        {
            if (! previousCues) return "No changes to undo.";
            auto error = commit (std::make_unique<juce::XmlElement> (*previousCues));
            if (error.isEmpty()) previousCues.reset();
            return error;
        }
        auto next = std::make_unique<juce::XmlElement> (*cues);
        if (cmd == "save")
        {
            auto* tone = next->getChildByAttribute ("id", id);
            const auto name = request.getProperty ("name", "").toString().trim().substring (0, 48);
            if (! tone || id.isEmpty() || id != editingTone || ! ampForEditor()) return "Open the tone again.";
            if (name.isEmpty()) return "Name this tone first.";
            auto state = stateToXml (*ampForEditor(), "State");
            if (state->getAllSubText().isEmpty()) return "Cannot read this amp.";
            tone->setAttribute ("name", name);
            tone->removeChildElement (tone->getChildByName ("State"), true);
            tone->addChildElement (state.release());
            auto error = commit (std::move (next));
            if (error.isEmpty()) disarmCues();
            return error;
        }
        if (bar < 1 || bar > 100000) return "Check the bar number.";
        if (cmd == "move")
        {
            const int from = request.getProperty ("from", 0);
            auto* cue = next->getChildByAttribute ("bar", juce::String (from));
            if (! cue || from <= 1 || next->getChildByAttribute ("bar", juce::String (bar)))
                return "Choose an unused start bar.";
            cue->setAttribute ("bar", bar);
            return commit (std::move (next));
        }
        if (cmd == "capture")
        {
            auto* amp = getAmp();
            if (! amp || isAmpBypassed()) return "Load a VST3 amp and turn bypass off.";
            const auto name = request.getProperty ("name", "").toString().trim().substring (0, 48);
            if (name.isEmpty()) return "Name this tone first.";
            auto state = stateToXml (*amp, "State");
            if (state->getAllSubText().isEmpty()) return "This amp did not return a preset state.";
            auto* tone = next->createNewChildElement ("Tone");
            id = juce::Uuid().toString();
            tone->setAttribute ("id", id);
            tone->setAttribute ("name", name);
            tone->setAttribute ("amp", amp->getName());
            tone->addChildElement (amp->getPluginDescription().createXml().release());
            tone->addChildElement (state.release());
        }
        else if (cmd != "remove" && (cmd != "assign" || ! next->getChildByAttribute ("id", id)))
            return "Select a saved tone.";
        if (auto* old = next->getChildByAttribute ("bar", juce::String (bar)))
            next->removeChildElement (old, true);
        if (cmd != "remove")
        {
            auto* cue = next->createNewChildElement ("Cue");
            cue->setAttribute ("bar", bar);
            cue->setAttribute ("tone", id);
        }
        int count = 0;
        for (int i = next->getNumChildElements(); --i >= 0;)
        {
            auto* tone = next->getChildElement (i);
            if (! tone->hasTagName ("Tone")) continue;
            if (next->getChildByAttribute ("tone", tone->getStringAttribute ("id"))) ++count;
            else next->removeChildElement (tone, true);
        }
        if (count > 6) return "Use up to six different tones. Reuse one at additional bars.";
        return commit (std::move (next));
    };
    auto* result = new juce::DynamicObject();
    result->setProperty ("error", apply());
    result->setProperty ("song", song);
    result->setProperty ("armed", rackNode != nullptr && editingTone.isEmpty());
    result->setProperty ("editing", editingTone);
    result->setProperty ("canUndo", previousCues != nullptr);
    result->setProperty ("amp", hasAmp() ? getAmp()->getName() : juce::String());
    result->setProperty ("bypassed", isAmpBypassed());
    juce::Array<juce::var> rows;
    for (auto* cue : cues->getChildWithTagNameIterator ("Cue"))
    {
        const auto id = cue->getStringAttribute ("tone");
        if (auto* tone = cues->getChildByAttribute ("id", id))
        {
            auto* item = new juce::DynamicObject();
            item->setProperty ("bar", cue->getIntAttribute ("bar"));
            item->setProperty ("id", id);
            item->setProperty ("name", tone->getStringAttribute ("name"));
            item->setProperty ("amp", tone->getStringAttribute ("amp"));
            rows.add (juce::var (item));
        }
    }
    result->setProperty ("rows", rows);
    return juce::var (result);
}
