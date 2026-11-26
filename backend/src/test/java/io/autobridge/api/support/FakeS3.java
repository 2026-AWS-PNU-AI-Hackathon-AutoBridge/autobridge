package io.autobridge.api.support;

import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import org.apache.pdfbox.Loader;
import org.apache.pdfbox.text.PDFTextStripper;
import org.mockito.Mockito;
import software.amazon.awssdk.core.ResponseBytes;
import software.amazon.awssdk.core.sync.RequestBody;
import software.amazon.awssdk.services.s3.S3Client;
import software.amazon.awssdk.services.s3.model.GetObjectRequest;
import software.amazon.awssdk.services.s3.model.GetObjectResponse;
import software.amazon.awssdk.services.s3.model.ListObjectsV2Request;
import software.amazon.awssdk.services.s3.model.ListObjectsV2Response;
import software.amazon.awssdk.services.s3.model.NoSuchKeyException;
import software.amazon.awssdk.services.s3.model.PutObjectRequest;
import software.amazon.awssdk.services.s3.model.PutObjectResponse;
import software.amazon.awssdk.services.s3.model.S3Exception;
import software.amazon.awssdk.services.s3.model.S3Object;

/**
 * 메모리 S3 (Mockito 목 위에): PutObject(If-None-Match: * 이면 이미 있는 키에 412), GetObject(없으면 404),
 * ListObjectsV2(접두사). 여러 시험이 따로 만들던 가짜 S3를 한곳에 둔다.
 */
public final class FakeS3 {
  public final S3Client client = Mockito.mock(S3Client.class);
  public final Map<String, byte[]> objects = new ConcurrentHashMap<>();

  public FakeS3() {
    Mockito.when(
            client.putObject(Mockito.any(PutObjectRequest.class), Mockito.any(RequestBody.class)))
        .thenAnswer(call -> {
          PutObjectRequest put = call.getArgument(0);
          byte[] bytes =
              call.<RequestBody>getArgument(1).contentStreamProvider().newStream().readAllBytes();
          if ("*".equals(put.ifNoneMatch())) {
            if (objects.putIfAbsent(put.key(), bytes) != null)
              throw S3Exception.builder().statusCode(412).message("PreconditionFailed").build();
          } else objects.put(put.key(), bytes);
          return PutObjectResponse.builder().build();
        });
    Mockito.when(client.getObjectAsBytes(Mockito.any(GetObjectRequest.class)))
        .thenAnswer(call -> {
          GetObjectRequest get = call.getArgument(0);
          var bytes = objects.get(get.key());
          if (bytes == null)
            throw NoSuchKeyException.builder().statusCode(404).message("missing").build();
          return ResponseBytes.fromByteArray(GetObjectResponse.builder().build(), bytes);
        });
    Mockito.when(client.listObjectsV2(Mockito.any(ListObjectsV2Request.class)))
        .thenAnswer(call -> {
          ListObjectsV2Request list = call.getArgument(0);
          var found =
              objects.entrySet().stream()
                  .filter(entry -> entry.getKey().startsWith(list.prefix()))
                  .sorted(Map.Entry.comparingByKey())
                  .limit(list.maxKeys() == null ? 1000 : list.maxKeys())
                  .map(entry ->
                      S3Object.builder()
                          .key(entry.getKey())
                          .size((long) entry.getValue().length)
                          .build())
                  .toList();
          return ListObjectsV2Response.builder().contents(found).build();
        });
  }

  public FakeS3 with(String key, byte[] bytes) {
    objects.put(key, bytes);
    return this;
  }

  /** 저장된 PDF의 글자 (공백 없앰). */
  public String pdfText(String key) throws Exception {
    try (var document = Loader.loadPDF(objects.get(key))) {
      return new PDFTextStripper().getText(document).replaceAll("\\s", "");
    }
  }
}
