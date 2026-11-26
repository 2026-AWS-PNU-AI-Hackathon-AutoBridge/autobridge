package io.autobridge.api.artifact;

import io.autobridge.api.auth.SessionCodec;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RestController;

/** 산출물 4종 주소 (B4). */
@RestController
public class ArtifactController {
  private final ArtifactService artifacts;

  public ArtifactController(ArtifactService artifacts) {
    this.artifacts = artifacts;
  }

  @GetMapping("/v1/jobs/{jobId}/artifacts")
  public ArtifactService.ArtifactList artifacts(
      @PathVariable String jobId, @AuthenticationPrincipal SessionCodec.SessionUser user) {
    return artifacts.list(jobId, user.userId());
  }
}
