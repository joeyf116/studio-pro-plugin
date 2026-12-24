#pragma once

#include "PluginProcessor.h"

// Standalone sessions only. The web view can select a score by content ID,
// never by a filesystem path. Keep the lightweight catalog separate from the
// processor snapshots so listing songs never decodes the embedded scores.
class SongLibrary
{
public:
    static juce::String key (const juce::MemoryBlock& data)
    {
        if (data.isEmpty()) return {};
        juce::uint64 hash = 14695981039346656037ULL;
        const auto* bytes = static_cast<const juce::uint8*> (data.getData());
        for (size_t i = 0; i < data.getSize(); ++i)
            hash = (hash ^ bytes[i]) * 1099511628211ULL;
        return juce::String::toHexString ((juce::int64) hash).paddedLeft ('0', 16);
    }

    juce::String current;

    void attach (OverwoundProcessor& processor, const juce::String& id)
    {
        if (id == current) return;
        current = id;
        validated = false;
        if (valid (id))
            processor.getPracticePlayer().seek ((double) metadata (id).getProperty ("position", 0.0));
    }

    bool save (OverwoundProcessor& processor, const juce::var& info = {})
    {
        if (! processor.isRunningInApp() || ! valid (current)) return true;
        if (info.getProperty ("id", "").toString() == current) validated = true;
        if (! validated) return true;

        const auto s = processor.getSession();
        if (key (s.scoreData) != current) return false;
        auto entry = metadata (current);
        auto* obj = entry.getDynamicObject();
        if (info.isObject())
            for (auto field : { "title", "artist", "tuning" })
                obj->setProperty (field, info.getProperty (field, "").toString().substring (0, 180));

        obj->setProperty ("name", s.scoreName);
        obj->setProperty ("speed", s.speed);
        obj->setProperty ("from", s.loopFromBar);
        obj->setProperty ("to", s.loopToBar);
        obj->setProperty ("position", processor.getPracticePlayer().getState().position);
        obj->setProperty ("updated", juce::Time::currentTimeMillis());

        juce::MemoryBlock state;
        processor.getStateInformation (state);
        return directory().createDirectory().wasOk()
            && snapshot (current).replaceWithData (state.getData(), state.getSize())
            && writeMetadata (current, entry);
    }

    bool contains (const juce::String& id) const
    {
        return valid (id) && snapshot (id).existsAsFile();
    }

    bool restore (OverwoundProcessor& processor, const juce::String& id)
    {
        if (! processor.isRunningInApp() || ! contains (id)) return false;
        juce::MemoryBlock state, score;
        if (! snapshot (id).loadFileAsData (state) || state.getSize() > 0x7fffffff) return false;
        const auto size = (int) state.getSize();
        const auto xml = juce::AudioProcessor::getXmlFromBinary (state.getData(), size);
        if (! xml || ! xml->hasTagName (StorageNames::stateTag)) return false;
        auto* embedded = xml->getChildByName ("Score");
        if (! embedded || ! score.fromBase64Encoding (embedded->getAllSubText()) || key (score) != id)
            return false;

        auto& player = processor.getPracticePlayer();
        player.stop();
        player.getSynth().clear();
        processor.setStateInformation (state.getData(), size);
        current.clear();
        attach (processor, id);
        return true;
    }

    juce::Array<juce::var> items() const
    {
        juce::Array<juce::var> result;
        for (const auto& file : directory().findChildFiles (juce::File::findFiles, false, "*.song"))
        {
            const auto id = file.getFileNameWithoutExtension();
            if (valid (id)) result.add (metadata (id));
        }
        return result;
    }

    bool edit (const juce::String& id, const juce::var& change)
    {
        if (! contains (id)) return false;
        auto entry = metadata (id);
        auto* obj = entry.getDynamicObject();
        if (change.hasProperty ("favorite")) obj->setProperty ("favorite", (bool) change["favorite"]);
        if (change.hasProperty ("playlist")) obj->setProperty ("playlist", change["playlist"].toString().trim().substring (0, 60));
        return writeMetadata (id, entry);
    }

    bool importScore (const juce::File& file, const juce::MemoryBlock& data, const juce::var& details)
    {
        const auto id = key (data);
        if (! valid (id) || contains (id) || directory().createDirectory().failed()) return false;
        juce::XmlElement xml (StorageNames::stateTag);
        xml.setAttribute ("mode", "practice");
        xml.setAttribute ("scoreName", file.getFileName());
        xml.createNewChildElement ("Score")->addTextElement (data.toBase64Encoding());
        for (auto ext : { ".wav", ".flac", ".mp3", ".ogg" })
        {
            const auto audio = file.withFileExtension (ext);
            if (audio.existsAsFile())
            {
                xml.setAttribute ("backingTrack", audio.getFullPathName());
                break;
            }
        }
        juce::MemoryBlock state;
        juce::AudioProcessor::copyXmlToBinary (xml, state);
        auto entry = metadata (id);
        auto* obj = entry.getDynamicObject();
        obj->setProperty ("name", file.getFileName());
        for (auto field : { "title", "artist", "tuning" })
            obj->setProperty (field, details.getProperty (field, "").toString().substring (0, 180));
        return writeMetadata (id, entry) && snapshot (id).replaceWithData (state.getData(), state.getSize());
    }

    bool backup (const juce::File& parent, const juce::String& history = {}) const
    {
        const auto target = parent.getNonexistentChildFile ("Overwound Library", "");
        if (target.createDirectory().failed()) return false;
        if (history.isNotEmpty() && ! target.getChildFile ("practice.json").replaceWithText (history)) return false;
        for (const auto& file : directory().findChildFiles (juce::File::findFiles, false))
            if (valid (file.getFileNameWithoutExtension()) && file.hasFileExtension ("song;json")
                && ! file.copyFileTo (target.getChildFile (file.getFileName())))
                return false;
        return true;
    }

private:
    bool validated = false;
    static bool valid (const juce::String& id) { return id.length() == 16 && id.containsOnly ("0123456789abcdef"); }
    static juce::File directory()
    {
        return juce::File::getSpecialLocation (juce::File::userApplicationDataDirectory)
            .getChildFile (StorageNames::dataFolder).getChildFile ("Library");
    }
    static juce::File snapshot (const juce::String& id) { return directory().getChildFile (id + ".song"); }
    static juce::File catalog (const juce::String& id) { return directory().getChildFile (id + ".json"); }
    static juce::var metadata (const juce::String& id)
    {
        auto entry = juce::JSON::parse (catalog (id));
        if (! entry.isObject()) entry = new juce::DynamicObject();
        entry.getDynamicObject()->setProperty ("id", id);
        return entry;
    }
    static bool writeMetadata (const juce::String& id, const juce::var& entry)
    {
        return catalog (id).replaceWithText (juce::JSON::toString (entry));
    }
};
