package com.elexvx.humite.updates;

import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;

import org.junit.jupiter.api.Test;

class SystemUpdateSchedulerTest {
    @Test
    void pollInvokesScheduledCheckAndSwallowsExceptionsWithoutCrashingScheduler() {
        var service = mock(SystemUpdateService.class);
        var scheduler = new SystemUpdateScheduler(service);

        scheduler.poll();
        verify(service).runScheduledCheckIfDue();

        doThrow(new IllegalStateException("transient failure")).when(service).runScheduledCheckIfDue();
        scheduler.poll();
    }
}
