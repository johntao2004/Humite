package com.elexvx.humite.common;

/**
 * Marker for exceptions that carry an explicit i18n message key and arguments rather than raw JDK text.
 */
public interface LocalizedMessageException {
    String messageKey();

    Object[] messageArgs();
}
