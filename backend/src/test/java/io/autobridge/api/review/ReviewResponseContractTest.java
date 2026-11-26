package io.autobridge.api.review;

import static org.junit.jupiter.api.Assertions.assertTrue;

import io.autobridge.api.Contracts;
import io.autobridge.api.job.JobRepository;
import io.autobridge.api.review.ReviewService.Decision;
import io.autobridge.api.review.ReviewService.ReviewRequest;
import io.autobridge.api.support.FakeS3;
import io.autobridge.api.support.TestJson;
import io.autobridge.api.support.TestProps;
import org.junit.jupiter.api.Tag;
import org.junit.jupiter.api.Test;
import org.mockito.Mockito;

/** B1 · B2 응답을 openapi.public.json 스키마로 검사한다 (B3 · B4는 approval · artifact 시험). */
@Tag("contract")
class ReviewResponseContractTest {
  private final JobRepository jobs = Mockito.mock(JobRepository.class);
  private final ReviewService review =
      new ReviewService(
          jobs,
          ReviewServiceTest.presigner(),
          new FakeS3().with("pages/doc_1/p1.png", new byte[1]).client,
          TestProps.props());

  private void matches(Object evidence) throws Exception {
    Contracts.assertResponse(
        "B1", "get", "/v1/jobs/{jobId}/points/{pointId}/evidence", 200, evidence);
  }

  @Test
  void evidenceAndReviewMatchContract() throws Exception {
    Mockito.when(jobs.get("job_123")).thenReturn(ReviewServiceTest.job("{'docKey': 'doc_1'}"));
    Mockito.when(jobs.getPoint("job_123", "energy_active_import"))
        .thenReturn(
            TestJson.tree(
                "{'evidence': {'page': 1, 'row': 36, 'text': '30033 32 4 순방향유효전력량'},"
                    + " 'pageImageKey': 'pages/doc_1/p1.png', 'aiRead': '30033 + 30531 (Giga)',"
                    + " 'codeRead': '30033 · 비고 열'}"));
    var evidence = review.evidence("job_123", "energy_active_import");
    matches(evidence);
    assertTrue(evidence.pageImageUrl().contains("/pages/doc_1/p1.png?"));
    // 저장된 쪽 이미지 키가 없어도 pages/{docKey}/p{n}.png 규칙으로 찾는다 (없으면 null)
    Mockito.when(jobs.getPoint("job_123", "volt_avg"))
        .thenReturn(
            TestJson.tree(
                "{'evidence': {'page': 3, 'row': 5, 'text': '전압'}, 'aiRead': '0 · float32', 'codeRead': '0'}"));
    matches(review.evidence("job_123", "volt_avg"));

    // ai가 저장하는 TableRow 객체 · null 읽기도 문자열로 바꿔 계약을 지킨다
    Mockito.when(jobs.getPoint("job_123", "stored")).thenReturn(ReviewServiceTest.aiStoredPoint());
    matches(review.evidence("job_123", "stored"));

    Mockito.when(jobs.review("job_123", "energy_active_import", "ok", null, null)).thenReturn(2);
    Contracts.assertResponse(
        "B2",
        "post",
        "/v1/jobs/{jobId}/review",
        200,
        review.review(
            "job_123", new ReviewRequest("energy_active_import", Decision.OK, null, null)));
  }
}
