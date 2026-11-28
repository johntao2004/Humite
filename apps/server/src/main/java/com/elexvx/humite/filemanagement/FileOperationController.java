package com.elexvx.humite.filemanagement;

import com.elexvx.humite.common.ApiException;
import com.elexvx.humite.common.HumiteMessages;
import com.elexvx.humite.filemanagement.FileOperationModels.ExecuteRequest;
import com.elexvx.humite.filemanagement.FileOperationModels.FileVersionList;
import com.elexvx.humite.filemanagement.FileOperationModels.Operation;
import com.elexvx.humite.filemanagement.FileOperationModels.Preview;
import com.elexvx.humite.filemanagement.FileOperationModels.PreviewRequest;
import com.elexvx.humite.filemanagement.FileOperationModels.VersionRestorePreviewRequest;
import jakarta.validation.Valid;
import java.security.Principal;
import java.util.UUID;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.context.annotation.Profile;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

@RestController
@Profile("api")
@RequestMapping("/api/v1/file-operations")
@PreAuthorize("hasAnyRole('OWNER','ADMIN')")
// 管理角色的预览与执行接口；重命名直接同步完成，其余文件任务入队由后台执行。
// Management endpoints for preview and execution; renames complete synchronously while other tasks queue for the worker.
public class FileOperationController {
    private final FileOperationService service;
    private final FileOperationRepository operations;
    private final HumiteMessages messages;

    public FileOperationController(FileOperationService service, FileOperationRepository operations) {
        this(service, operations, (HumiteMessages) null);
    }

    @Autowired
    public FileOperationController(FileOperationService service, FileOperationRepository operations,
                                   ObjectProvider<HumiteMessages> messagesProvider) {
        this(service, operations, messagesProvider == null ? null : messagesProvider.getIfAvailable());
    }

    private FileOperationController(FileOperationService service, FileOperationRepository operations,
                                    HumiteMessages messages) {
        this.service = service;
        this.operations = operations;
        this.messages = messages == null ? HumiteMessages.defaultInstance() : messages;
    }

    @PostMapping("/preview")
    Preview preview(@Valid @RequestBody PreviewRequest request, Principal principal) {
        return service.preview(request, principal);
    }

    @PostMapping
    Operation execute(@Valid @RequestBody ExecuteRequest request,
                      @RequestHeader("Idempotency-Key") String idempotencyKey,
                      Principal principal) {
        Operation operation = service.execute(request, idempotencyKey, principal);
        if (operation.type() == FileOperationType.RENAME && operation.status() != FileOperationStatus.SUCCEEDED) {
            throw ApiException.conflict(
                    operation.errorCode() == null ? "RENAME_FAILED" : operation.errorCode(),
                    operation.errorDetail() == null || operation.errorDetail().isBlank()
                            ? messages.get("error.file_op.rename_failed")
                            : operation.errorDetail());
        }
        return operation;
    }

    @GetMapping("/book-files/{bookFileId}/versions")
    FileVersionList versions(@PathVariable UUID bookFileId, Principal principal) {
        return service.listVersions(bookFileId, principal);
    }

    @PostMapping("/versions/{versionId}/restore/preview")
    Preview previewVersionRestore(@PathVariable UUID versionId,
                                  @Valid @RequestBody VersionRestorePreviewRequest request,
                                  Principal principal) {
        return service.previewVersionRestore(versionId, request.expectedFingerprint(), principal);
    }

    @PostMapping("/versions/{versionId}/restore")
    Operation restoreVersion(@PathVariable UUID versionId, @Valid @RequestBody ExecuteRequest request,
                             @RequestHeader("Idempotency-Key") String idempotencyKey, Principal principal) {
        return service.executeForVersion(versionId, request, idempotencyKey, principal);
    }

    @GetMapping("/{id}")
    Operation get(@PathVariable UUID id) {
        return operations.find(id)
                .orElseThrow(() -> ApiException.localizedNotFound("OPERATION_NOT_FOUND", "error.file_op.operation_not_found"));
    }
}
