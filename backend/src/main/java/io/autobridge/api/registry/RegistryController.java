package io.autobridge.api.registry;

import io.autobridge.api.common.ApiException;
import io.autobridge.api.common.IdempotencyService.StoredResponse;
import io.autobridge.api.common.web.IdempotentRequests;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.validation.Valid;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import tools.jackson.databind.JsonNode;

/** 등록부 목록(F1) · 상세(F2) · 장치 식별(F3) · 설비 연결(F4, 관리자만 — SecurityConfig). */
@RestController
@RequestMapping("/v1")
public class RegistryController {
  private final RegistryService registry;
  private final IdempotentRequests idempotent;

  public RegistryController(RegistryService registry, IdempotentRequests idempotent) {
    this.registry = registry;
    this.idempotent = idempotent;
  }

  @GetMapping("/registry")
  public RegistryService.ProfileList list() {
    return registry.list();
  }

  @GetMapping("/registry/{profileId}")
  public RegistryService.ProfileDetail detail(
      @PathVariable String profileId, @RequestParam(required = false) String version) {
    if (version == null) return registry.detail(profileId, null);
    try {
      return registry.detail(profileId, Integer.parseInt(version));
    } catch (NumberFormatException error) {
      throw ApiException.invalid("Invalid version");
    }
  }

  @PostMapping("/devices/identify")
  public JsonNode identify(@Valid @RequestBody RegistryService.IdentifyRequest body) {
    return registry.identify(body);
  }

  /** 201 + DeviceCreated. */
  @PostMapping("/devices")
  public ResponseEntity<Object> connect(
      @Valid @RequestBody RegistryService.DeviceCreate body, HttpServletRequest request) {
    return idempotent.run(request, body, () -> StoredResponse.created(registry.connect(body)));
  }
}
