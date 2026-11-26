package io.autobridge.api.upload;

import jakarta.validation.Valid;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RestController;

/** 업로드 주소 발급 (A1). */
@RestController
public class UploadController {
  private final UploadService uploads;

  public UploadController(UploadService uploads) {
    this.uploads = uploads;
  }

  @PostMapping("/v1/uploads")
  public UploadService.UploadTicket upload(@Valid @RequestBody UploadService.UploadRequest body) {
    return uploads.ticket(body);
  }
}
