package io.autobridge.api.chat;

import io.autobridge.api.common.IdempotencyService.StoredResponse;
import io.autobridge.api.common.web.IdempotentRequests;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.validation.Valid;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RestController;

/** Agent 대화 시작 (E1) — 202 + Location(A5 주소). */
@RestController
public class ChatController {
  private final ChatService chat;
  private final IdempotentRequests idempotent;

  public ChatController(ChatService chat, IdempotentRequests idempotent) {
    this.chat = chat;
    this.idempotent = idempotent;
  }

  @PostMapping("/v1/chat")
  public ResponseEntity<Object> start(
      @Valid @RequestBody ChatService.ChatRequest body, HttpServletRequest request) {
    return idempotent.run(
        request,
        body,
        () -> {
          var accepted = chat.start(body);
          return StoredResponse.accepted(accepted, accepted.location());
        });
  }
}
