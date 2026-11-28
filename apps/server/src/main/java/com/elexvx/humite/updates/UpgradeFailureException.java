package com.elexvx.humite.updates;

/**
 * Categorized upgrade failure carrying stage progress percentage and machine-readable error code.
 */
final class UpgradeFailureException extends RuntimeException {
    private final int progressPercent;
    private final String errorCode;

    UpgradeFailureException(int progressPercent, String errorCode, String message) {
        super(message);
        this.progressPercent = progressPercent;
        this.errorCode = errorCode;
    }

    int progressPercent() {
        return progressPercent;
    }

    String errorCode() {
        return errorCode;
    }
}
