#pragma once

/** Names saved on players' computers and inside their Studio Pro songs. The app
    was called StudioProTab when these were chosen. Changing one would orphan
    existing settings, libraries or plugin state, so they stay as they are. */
namespace StorageNames
{
    inline constexpr auto dataFolder   = "StudioProTab";           // under %APPDATA%
    inline constexpr auto settingsFile = "StudioProTab Practice";  // + ".settings"
    inline constexpr auto stateTag     = "StudioProTab";           // root element of the saved state
}
