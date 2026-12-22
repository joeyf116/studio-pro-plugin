#include "../core/InputMonitor.h"
#include <cmath>
#include <iostream>
#include <array>
int main()
{
    for (double rate : {44100.,48000.,96000.})
    for (double hz : {41.203,82.407,110.,329.63,440.,880.})
    {
        InputMonitor input;
        input.enabled = true;
        input.prepare(rate);
        std::array<float,256> data {};
        double found = -1;
        for(int offset=0;offset<rate/6;offset+=256)
        {
            for(int i=0;i<256;++i)
                data[(size_t)i] = (float)(0.25 * std::sin(6.28318530718 * hz * (offset+i)/rate));
            input.push(data.data(),data.data(),256,1+offset/rate,1);
            found=input.readHz();
            if(found>=0)break;
        }
        if(std::abs(found-hz)>hz*0.01 || std::abs(input.onset.load()-1)>0.002)
        {
            std::cerr << rate << " Hz: expected " << hz << ", got " << found << std::endl;
            return 1;
        }
    }
    std::cout<<"18 pitch and attack checks passed"<<std::endl;
}
