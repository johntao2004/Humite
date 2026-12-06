package com.elexvx.humite.catalog;

import com.elexvx.humite.catalog.BookStatusService.BookStatusRequest;
import com.elexvx.humite.catalog.BookStatusService.BookStatusResponse;
import java.security.Principal;
import java.util.UUID;
import org.springframework.context.annotation.Profile;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.web.bind.annotation.PatchMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

@RestController
@Profile("api")
@RequestMapping("/api/v1/books")
@PreAuthorize("isAuthenticated()")
public class BookStatusController {
    private final BookStatusService statusService;

    public BookStatusController(BookStatusService statusService) {
        this.statusService = statusService;
    }

    @PatchMapping("/{id}/status")
    BookStatusResponse update(@PathVariable UUID id,
                              @RequestBody(required = false) BookStatusRequest input,
                              Principal principal) {
        return statusService.updateStatus(id, input, principal);
    }
}
