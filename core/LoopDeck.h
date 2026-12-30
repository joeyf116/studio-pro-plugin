#pragma once
#include "PracticePlayer.h"

// Message-thread model. Runs own their preallocated buffers until detached.
// Only complete, immutable clips cross over to disk jobs or history.
class LoopDeck
{
    using Clip = LoopRun::Clip;
    struct Layer
    {
        std::shared_ptr<Clip> data;
        juce::String name;
        float volume = 1, pan = 0;
        bool mute = false, solo = false;
        juce::Array<juce::var> peaks;

        void measure()
        {
            for (size_t i = 0; i < 96; ++i)
            {
                float peak = 0;
                for (size_t j = i*data->size()/96; j < (i+1)*data->size()/96; ++j)
                    peak = std::max (peak, std::abs ((*data)[j]));
                peaks.add (peak);
            }
        }
        float gain (bool anySolo, bool right) const
        {
            if (mute || (anySolo && !solo)) return 0;
            return volume * std::min (1.f, 1.f + (right ? pan : -pan));
        }
    };
    using Stack = std::vector<Layer>;
    Stack layers, undo, redo;
    bool canUndo = false, canRedo = false, dirty = false, saving = false;
    juce::String id, note, label;
    juce::File file;
    std::unique_ptr<LoopRun> run;
    int seen = 0, version = 1, sent = 0, rate = 0, length = 0;
    double start = 0, speed = 1;
    std::future<bool> job;
    juce::String jobTitle;
    bool pendingExport = false;
    juce::int64 saveAt = 0;
    static constexpr int maxFrames = 48000 * 90;

    static bool soloed (const Stack& stack)
    {
        return std::any_of (stack.begin(), stack.end(), [] (const auto& layer) { return layer.solo; });
    }
    void mix()
    {
        if (!run) return;
        const bool solo = soloed (layers);
        for (size_t i = 0; i < layers.size(); ++i)
        {
            run->mix[i].left = layers[i].gain (solo, false);
            run->mix[i].right = layers[i].gain (solo, true);
        }
    }
    void changed()
    {
        ++version;
        dirty = true;
        saveAt = juce::Time::currentTimeMillis()+350;
    }
    void checkpoint()
    {
        undo = layers;
        canUndo = true;
        canRedo = false;
        redo.clear();
    }
    void collect()
    {
        if (!run) return;
        const int done = run->completed.load();
        if (done <= seen) return;
        if (run->replaced >= 0 && seen == 0)
        {
            checkpoint();
            auto& layer = layers[(size_t) run->replaced];
            layer.data = run->replacement;
            layer.peaks.clear();
            layer.measure();
            changed();
        }
        while ((int) layers.size() < done)
        {
            checkpoint();
            Layer layer;
            layer.data = run->layers[layers.size()];
            layer.name = "Layer " + juce::String ((int) layers.size()+1);
            layer.measure();
            layers.push_back (std::move (layer));
            changed();
        }
        seen = done;
        mix();
    }

    static bool save (const juce::File& target, const Stack& stack, int hz, int frames,
                      double at, double ratio, const juce::String& title)
    {
        if (target.getParentDirectory().createDirectory().failed()) return false;
        juce::TemporaryFile temp (target);
        {
            auto out = temp.getFile().createOutputStream();
            if (!out) return false;
            out->writeInt (0x4f574c31);
            out->writeInt (hz);
            out->writeInt (frames);
            out->writeDouble (at);
            out->writeDouble (ratio);
            out->writeString (title);
            out->writeInt ((int) stack.size());
            for (const auto& layer : stack)
            {
                out->writeString (layer.name);
                out->writeFloat (layer.volume);
                out->writeFloat (layer.pan);
                out->writeBool (layer.mute);
                out->writeBool (layer.solo);
                if (!out->write (layer.data->data(), layer.data->size()*sizeof (float))) return false;
            }
            out->flush();
            if (out->getStatus().failed()) return false;
        }
        return temp.overwriteTargetFileWithTemporary();
    }
    bool restore()
    {
        auto in = file.createInputStream();
        if (!in || in->readInt() != 0x4f574c31) return false;
        rate = in->readInt();
        length = in->readInt();
        start = in->readDouble();
        speed = in->readDouble();
        label = in->readString();
        const auto count = in->readInt();
        if (count < 0 || count > LoopRun::limit || length < 1 || length > maxFrames ||
            rate < 8000 || rate > 384000 || !(speed >= .25 && speed <= 1.5) ||
            !(start >= 0 && start < 86400)) return false;
        Stack next;
        for (int i = 0; i < count; ++i)
        {
            Layer layer;
            layer.name = in->readString().substring (0, 40);
            layer.volume = in->readFloat();
            layer.pan = in->readFloat();
            if (!(layer.volume >= 0 && layer.volume <= 1 && std::abs (layer.pan) <= 1)) return false;
            layer.mute = in->readBool();
            layer.solo = in->readBool();
            layer.data = std::make_shared<Clip> ((size_t) length*2);
            if (in->read (layer.data->data(), length*8) != length*8) return false;
            layer.measure();
            next.push_back (std::move (layer));
        }
        layers.swap (next);
        return true;
    }

    static bool wave (const Stack& stack, int hz, int frames, int index, const juce::File& target)
    {
        auto out = target.createOutputStream();
        if (!out) return false;
        // Stereo 24-bit PCM. A stem is the unmodified take. The mix uses the
        // layer faders and one uniform trim if it would exceed full scale.
        const bool solo = soloed (stack);
        Clip data ((size_t) frames*2);
        for (int i = 0; i < (int) stack.size(); ++i)
        {
            if (index >= 0 && i != index) continue;
            const auto& layer = stack[(size_t) i];
            for (size_t j = 0; j < data.size(); ++j)
                data[j] += (*layer.data)[j] * (index >= 0 ? 1.f : layer.gain (solo, j%2 != 0));
        }
        float peak = 1;
        for (auto v : data) peak = std::max (peak, std::abs (v));
        out->write ("RIFF", 4); out->writeInt (36+frames*6); out->write ("WAVEfmt ", 8);
        out->writeInt (16); out->writeShort (1); out->writeShort (2);
        out->writeInt (hz); out->writeInt (hz*6); out->writeShort (6); out->writeShort (24);
        out->write ("data", 4); out->writeInt (frames*6);
        for (auto v : data)
        {
            const auto sample = (unsigned) (int) std::round (v/peak*8388607.f);
            out->writeByte ((char) sample);
            out->writeByte ((char) (sample >> 8));
            out->writeByte ((char) (sample >> 16));
        }
        out->flush();
        return out->getStatus().wasOk();
    }

    void flush (bool wait)
    {
        if (job.valid())
        {
            if (!wait && job.wait_for (std::chrono::seconds (0)) != std::future_status::ready) return;
            const bool ok = job.get();
            note = ok ? jobTitle : "Write failed. Check disk space and save again.";
            if (!ok && saving) { dirty = true; saveAt = juce::Time::currentTimeMillis()+10000; }
            saving = pendingExport = false;
        }
        if (!dirty || (!wait && juce::Time::currentTimeMillis() < saveAt)) return;
        saving = true;
        dirty = false;
        jobTitle = "Saved locally";
        job = std::async (std::launch::async, save, file, layers, rate, length, start, speed, label);
        if (wait) { dirty = !job.get(); saving = false; }
    }
public:
    void stop (PracticePlayer& player)
    {
        if (!run) return;
        player.attachLoop (nullptr);
        collect();
        if (!run->freeMode) player.seek (start);
        run.reset();
        ++version;
    }
    void close (PracticePlayer& player)
    {
        stop (player);
        flush (true);
    }
    void select (PracticePlayer& player, const juce::String& song)
    {
        if (id == song) return;
        close (player);
        if (dirty) { note = "Save failed. Retry before switching loops."; return; }
        id = song;
        layers.clear(); undo.clear(); redo.clear();
        canUndo = canRedo = false;
        note.clear(); label.clear();
        file = juce::File::getSpecialLocation (juce::File::userApplicationDataDirectory)
                .getChildFile (StorageNames::dataFolder).getChildFile ("Loops").getChildFile (song+".owl");
        if (file.existsAsFile())
            note = restore() ? "Restored local loop" : "Could not read saved loop";
        ++version;
    }
    void command (PracticePlayer& player, juce::String song, const juce::var& v, int delay)
    {
        auto get = [&] (const char* key) { return v.getProperty (key, {}); };
        auto op = get ("op").toString();
        const bool freeMode = (bool) get ("free");
        if (freeMode) song = "free";
        if (song.isEmpty()) { note = "Choose a song or Free loop."; return; }
        if (song != id && op != "open") return;
        select (player, song);
        if (id != song) return;
        collect();
        note.clear();
        int index = (int) v.getProperty ("index", -1);
        if (index < -1 || index >= (int) layers.size()) return;
        if (op == "open") { ++version; return; }
        if (op == "stop") { stop (player); return; }
        if (op == "mix" && index >= 0)
        {
            auto& l = layers[(size_t) index];
            l.volume = juce::jlimit (0.f, 1.f, (float) (double) get ("volume"));
            l.pan = juce::jlimit (-1.f, 1.f, (float) (double) get ("pan"));
            l.mute = (bool) get ("mute");
            l.solo = (bool) get ("solo");
            l.name = get ("name").toString().trim().substring (0, 40);
            mix(); changed(); return;
        }
        if (op == "save") { if (!layers.empty()) { changed(); saveAt = 0; } return; }
        if (op == "export" && !layers.empty())
        {
            if (job.valid()) { note = "Wait for saving to finish."; return; }
            auto folder = juce::File::getSpecialLocation (juce::File::userMusicDirectory)
                          .getChildFile ("Overwound").getChildFile ("Loops");
            if (folder.createDirectory().failed()) { note = "Cannot create export folder."; return; }
            auto name = index < 0 ? label : layers[(size_t) index].name;
            auto target = folder.getNonexistentChildFile (juce::File::createLegalFileName (name+" - "+id), ".wav");
            jobTitle = target.getFullPathName();
            pendingExport = true;
            job = std::async (std::launch::async, wave, layers, rate, length, index, target);
            return;
        }
        if (op == "clear" || op == "undo" || op == "redo")
        {
            stop (player);
            if (op == "clear") { checkpoint(); layers.clear(); }
            if (op == "undo" && canUndo) { redo = layers; layers = undo; canUndo = false; canRedo = true; }
            if (op == "redo" && canRedo) { undo = layers; layers = redo; canUndo = true; canRedo = false; }
            changed();
            return;
        }
        if (op != "record" && op != "play") return;
        if (op == "play" && layers.empty()) return;
        if (run)
        {
            if (op == "record" && index < 0 && run->phase.load() == LoopRun::playback
                && run->arm.load() < 0 && layers.size() < LoopRun::limit)
                run->arm = (int) layers.size();
            return;
        }
        const int hz = (int) std::round (player.loopRate());
        const double ratio = freeMode ? 1.0 : (double) get ("speed");
        const double at = (double) get ("start");
        const double size = (double) get ("duration") * hz / ratio;
        if (hz < 8000 || hz > 384000) { note = "Start your audio device first."; return; }
        if (!(size >= hz*.1 && size <= maxFrames && ratio >= .25 && ratio <= 1.5 && at >= 0 && at < 86400))
        { note = "Choose a shorter range (up to "+juce::String (maxFrames/hz)+" s) with a valid start."; return; }
        const int frames = (int) std::round (size);
        if (!layers.empty() && (rate != hz || length != frames || std::abs (start-at) > .00001
                               || std::abs (speed-ratio) > .00001))
        { note = "Restore "+label+" at "+juce::String (rate)+" Hz or export and clear first."; return; }
        if (op == "record" && index < 0 && layers.size() >= LoopRun::limit) return;
        if (delay >= frames/2) { note = "Choose a longer loop or lower audio latency."; return; }
        auto r = std::make_unique<LoopRun>();
        r->length = frames; r->rate = hz; r->speed = ratio; r->start = at;
        r->latency = std::max (0, delay);
        r->freeMode = freeMode;
        r->freeClick = (bool) get ("click");
        r->stopAfter = get ("after").toString() == "stop";
        r->continuous = get ("after").toString() == "continuous";
        r->initial = (int) layers.size();
        for (size_t i = 0; i < r->layers.size(); ++i)
            r->layers[i] = i < layers.size() ? layers[i].data : std::make_shared<Clip> ((size_t) frames*2);
        if (index >= 0)
        {
            r->replacement = std::make_shared<Clip> ((size_t) frames*2);
            r->replaced = index;
        }
        auto convert = [hz,ratio] (double value)
        {
            return (int) std::round (juce::jlimit (-300.0, 300.0, value/ratio)*hz);
        };
        auto beats = get ("beats");
        if (auto* list = beats.getArray())
            for (int i = 0; i+1 < list->size(); i+=2)
            {
                const int f = convert ((double) (*list)[i]);
                if (f >= frames) continue;
                auto& dest = f < 0 ? r->intro : r->grid;
                if (dest.empty() || f > dest.back().frame) dest.push_back ({ f, (bool) (*list)[i+1] });
            }
        if (r->grid.empty()) { note = "No beats in this range."; return; }
        r->countFrames = std::max (0, convert ((double) get ("countDuration")));
        r->preRoll = !freeMode && (bool) get ("preRoll");
        const auto lead = r->intro.empty() || op == "play" ? 0 : -r->intro.front().frame;
        r->startPass (op == "play" ? -1 : index < 0 ? r->initial : index, lead);
        if (layers.empty())
        {
            rate = hz; length = frames; start = at; speed = ratio;
            label = get ("label").toString().substring (0, 80);
            canRedo = canUndo = false; redo.clear(); undo.clear();
        }
        run = std::move (r);
        seen = 0;
        mix();
        player.attachLoop (run.get());
        ++version;
    }

    bool active() const { return run != nullptr; }
    juce::var status (PracticePlayer& player)
    {
        if (id.isEmpty()) return {};
        collect();
        if (run && run->finished.load()) stop (player);
        flush (false);
        auto* obj = new juce::DynamicObject();
        obj->setProperty ("phase", run ? (int) run->phase.load() : -1);
        obj->setProperty ("position", run ? (double) run->cursor.load()/length : 0.);
        obj->setProperty ("count", run ? run->remaining.load() : 0);
        obj->setProperty ("note", pendingExport ? "Exporting WAV…" : saving ? "Saving…" : note);
        obj->setProperty ("free", id == "free");
        obj->setProperty ("intro", run && run->introOnly.load());
        obj->setProperty ("undo", canUndo);
        obj->setProperty ("redo", canRedo);
        obj->setProperty ("label", layers.empty() ? "" : label);
        if (sent != version)
        {
            sent = version;
            juce::Array<juce::var> list;
            for (const auto& l : layers)
            {
                auto* entry = new juce::DynamicObject();
                entry->setProperty ("name", l.name);
                entry->setProperty ("volume", l.volume);
                entry->setProperty ("pan", l.pan);
                entry->setProperty ("mute", l.mute);
                entry->setProperty ("solo", l.solo);
                entry->setProperty ("peaks", l.peaks);
                list.add (juce::var (entry));
            }
            obj->setProperty ("layers", list);
        }
        return juce::var (obj);
    }
};
