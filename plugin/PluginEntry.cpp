// VST3 entry point: the processor and editor live in core/ and are shared
// with the standalone practice app.
#include "PluginProcessor.h"

juce::AudioProcessor* JUCE_CALLTYPE createPluginFilter()
{
    return new StudioProTabProcessor();
}
