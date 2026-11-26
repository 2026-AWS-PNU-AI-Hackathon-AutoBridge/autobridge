package io.autobridge.api.review;

import jakarta.validation.Valid;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

/** 포인트 근거(B1) · 검토 결과 저장(B2). */
@RestController
@RequestMapping("/v1/jobs/{jobId}")
public class ReviewController {
  private final ReviewService review;

  public ReviewController(ReviewService review) {
    this.review = review;
  }

  @GetMapping("/points/{pointId}/evidence")
  public ReviewService.Evidence evidence(@PathVariable String jobId, @PathVariable String pointId) {
    return review.evidence(jobId, pointId);
  }

  @PostMapping("/review")
  public ReviewService.ReviewResult review(
      @PathVariable String jobId, @Valid @RequestBody ReviewService.ReviewRequest body) {
    return review.review(jobId, body);
  }
}
