#include "StorageNames.h"
#include "LoopDeck.h"
#include <iostream>
#include <stdexcept>
// Offline test. Link with the same JUCE modules as PracticePlayerTest.
int main(){
    const auto key=juce::Uuid().toString().substring(0,16);
    PracticePlayer p;
    p.prepare(48000,313);
    LoopDeck d;
    auto cmd=[&](juce::String op){
        auto v=juce::JSON::parse(R"({"start":0,"duration":0.5,"speed":1,"label":"Test","after":"loop","countDuration":0.5,"beats":[-0.5,true,-0.25,false,0,true,0.25,false]})");
        v.getDynamicObject()->setProperty("op",op);
        d.command(p,key,v,321);
    };
    auto feed=[&](float val,int frames){
        float last=0;
        while(frames>0){
            int n=std::min(313,frames);
            juce::AudioBuffer<float> buf(2,n);
            for(int ch=0;ch<2;++ch)std::fill_n(buf.getWritePointer(ch),n,val);
            p.process(buf);
            last=buf.getSample(0,n-1);
            frames-=n;
        }
        return last;
    };
    auto check=[](bool ok){if(!ok)throw std::runtime_error("wrong loop playback");};
    cmd("open");cmd("record");feed(.9f,24321);feed(.1f,24000);d.status(p);
    check(std::abs(feed(0,500)-.1f)<.0001);
    cmd("record"); feed(0,47500);feed(.2f,24000);d.status(p);
    check(std::abs(feed(0,500)-.3f)<.0001);
    cmd("undo");cmd("play");check(std::abs(feed(0,500)-.1f)<.0001);
    cmd("redo");d.close(p);
    LoopDeck restored;
    auto v=juce::JSON::parse(R"({"op":"open"})");
    restored.command(p,key,v,0);
    auto state=restored.status(p);
    check(state.getProperty("layers",{}).size()==2);
    v.getDynamicObject()->setProperty("op","export");
    restored.command(p,key,v,0);
    restored.close(p);
    const auto folder=juce::File::getSpecialLocation(juce::File::userMusicDirectory)
                      .getChildFile("Overwound").getChildFile("Loops");
    const auto output=folder.getChildFile("Test - "+key+".wav");
    auto input=output.createInputStream();
    check(input && input->getTotalLength()==44+24000*6);
    input->setPosition(24);
    check(input->readInt()==48000);
    input->setPosition(44+500*6);
    check(std::abs((input->readInt()&0xffffff)/8388607.f-.3f)<.0001);
    input.reset();
    output.deleteFile();
    juce::File::getSpecialLocation(juce::File::userApplicationDataDirectory).getChildFile(StorageNames::dataFolder).getChildFile("Loops").getChildFile(key+".owl").deleteFile();
    std::cout<<"Real PracticePlayer loop recording, overdub, undo, redo, reload, WAV export passed\n";
}
