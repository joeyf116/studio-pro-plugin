#include "../core/LoopRun.h"
#include <cassert>
#include <iostream>

namespace
{
constexpr int size = 1000;
void prepare (LoopRun& r, int delay, int count)
{
    r.length = size;
    r.latency = delay;
    r.countFrames = count;
    r.rate = 10000;
    r.grid = {{0,true},{250,false},{500,false},{750,false}};
    r.intro = {{-500,true},{-250,false}};
    for (auto& layer : r.layers) layer = std::make_shared<LoopRun::Clip> (size*2);
}
float feed (LoopRun& r, int frames, float input)
{
    float last = 0;
    while (frames > 0 && !r.finished)
    {
        const int edge = r.clock < 0 ? -(int) r.clock : size-(int) (r.clock%size);
        const int n = std::min ({ frames, edge, 127 });
        float l[127], right[127];
        std::fill_n (l,n,input);
        std::fill_n (right,n,-input);
        r.process (l,right,n,.5f);
        last = l[n-1];
        assert (std::isfinite (last));
        frames -= n;
    }
    return last;
}
}

int main()
{
    LoopRun r;
    prepare (r, 37, 500);
    r.startPass (0,500);
    feed (r,500,9);
    assert (r.clock == 0 && r.phase == LoopRun::recording);
    feed (r,37,8);
    feed (r,963,1);
    assert (r.completed == 0);
    feed (r,37,1);
    assert (r.completed == 1 && r.phase == LoopRun::playback);
    for (int i=20;i<size-20;++i)
        assert ((*r.layers[0])[2*i] == 1 && (*r.layers[0])[2*i+1] == -1);
    assert (feed (r,700,0)==1);
    // Too late for the final half. Skip a wrap, count, then capture guitar only.
    r.arm = 1;
    feed (r,763,0);
    assert (r.clock==2500 && r.phase==LoopRun::counting && r.remaining==2);
    feed (r,537,0);
    feed (r,size,2);
    assert (r.completed==2 && (*r.layers[1])[800]==2);
    assert (feed (r,10,0)==3);
    r.mix[0].left=0;
    assert (feed (r,10,0)==2);
    for(int i=0;i<1000;i++) feed (r,size,0);
    assert (r.cursor==57);
    LoopRun shortLoop;
    prepare (shortLoop,0,2000);
    shortLoop.startPass (-1,0);
    feed (shortLoop,1,0);
    shortLoop.arm = 0;
    feed (shortLoop,999,0);
    assert (shortLoop.remaining==8);
    feed (shortLoop,2000,0);
    assert (shortLoop.phase==LoopRun::recording);
    shortLoop.stopAfter=true;
    feed (shortLoop,1200,1);
    assert (shortLoop.finished && shortLoop.completed==1 && shortLoop.clock==4000);
    for(int count : {0,500,1000,2000})
    {
        LoopRun continuous;
        prepare (continuous,13,count);
        continuous.continuous=true;
        continuous.startPass (0,0);
        feed (continuous,24000,1);
        assert (continuous.completed==8 && continuous.phase==LoopRun::playback);
        for(auto& clip:continuous.layers) assert ((*clip)[500]==1);
    }
    LoopRun replace;
    prepare (replace,20,500);
    replace.initial=1;
    replace.replaced=0;
    replace.replacement=std::make_shared<LoopRun::Clip>(size*2);
    replace.startPass(0,0);
    feed (replace,999,2);
    assert (replace.completed==0 && (*replace.layers[0])[500]==0);
    feed (replace,21,2);
    assert (replace.completed==1 && feed (replace,100,0)==2);
    std::cout<<"Looper timing, compensation, late arming, continuous and replacement passed\n";
}
