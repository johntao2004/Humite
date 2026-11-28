package com.elexvx.humite.updates;

import com.elexvx.humite.updates.SystemUpdateModels.UpgradeCapability;
import com.elexvx.humite.updates.SystemUpdateModels.UpgradeJobView;

/**
 * Executes an accepted system upgrade job asynchronously according to the verified runtime capability.
 */
public interface UpgradeExecutor {
    void executeAsync(UpgradeJobView job, UpgradeCapability capability);
}
