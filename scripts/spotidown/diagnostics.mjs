// Closed reason labels only. Never put provider-controlled text or URLs into a diagnostic.
export class DiagnosticError extends Error {
  constructor(code, reason, message) {
    super(message);
    this.code = code;
    this.reason = reason;
    this.transient = false;
  }
}

export function decode(status, raw) {
  if (status < 200 || status >= 300)
    throw new DiagnosticError(
      status,
      "http",
      "Сервис вернул HTTP " + status + ".",
    );
  const body = raw.trim();
  if (!body)
    throw new DiagnosticError(1005, "empty", "Сервис вернул пустой ответ.");
  if (body.startsWith("<"))
    throw new DiagnosticError(
      1005,
      "html",
      "Вместо данных получена HTML-страница.",
    );
  let value;
  try {
    value = JSON.parse(body);
  } catch {
    throw new DiagnosticError(
      1005,
      "invalid_json",
      "Ответ не является корректным JSON.",
    );
  }
  if (
    !value ||
    typeof value !== "object" ||
    Array.isArray(value) ||
    (!value.error && typeof value.data !== "string")
  )
    throw new DiagnosticError(
      1005,
      "schema",
      "Структура ответа отличается от ожидаемой.",
    );
  return value;
}

function matches(request) {
  try {
    const url = new URL(request.url());
    return (
      request.method() === "POST" &&
      url.origin === "https://spotidown.app" &&
      /^\/action\/?$/.test(url.pathname)
    );
  } catch {
    return false;
  }
}

export function observe(page, submit, signal, deadline = 17000) {
  return new Promise((resolve, reject) => {
    let sent = false,
      settled = false;
    const finish = (ok, value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      for (const [name, handler] of listeners) page.off(name, handler);
      signal.removeEventListener("abort", abort);
      (ok ? resolve : reject)(value);
    };
    const abort = () =>
      finish(
        false,
        new DiagnosticError(1012, "cancelled", "Операция остановлена."),
      );
    const listeners = [
      [
        "request",
        (r) => {
          if (matches(r)) sent = true;
        },
      ],
      [
        "response",
        (r) => {
          if (matches(r.request())) finish(true, r);
        },
      ],
      [
        "requestfailed",
        (r) => {
          if (!matches(r)) return;
          const message = r.failure()?.errorText || "";
          const [code, reason, text] = /ERR_CERT_|ERR_SSL_/.test(message)
            ? [1007, "tls", "Ошибка защищённого соединения."]
            : /ERR_NAME_NOT_RESOLVED|ERR_INTERNET_DISCONNECTED/.test(message)
              ? [
                  1006,
                  "dns",
                  "Не удалось установить соединение: DNS или сеть недоступны.",
                ]
              : [1008, "connection", "Браузер сообщил о сетевом сбое запроса."];
          finish(false, new DiagnosticError(code, reason, text));
        },
      ],
      [
        "close",
        () =>
          finish(
            false,
            new DiagnosticError(1004, "closed", "Окно сервиса закрыто."),
          ),
      ],
    ];
    const timer = setTimeout(
      () =>
        finish(
          false,
          new DiagnosticError(
            1004,
            sent ? "no_response" : "not_sent",
            sent
              ? "Запрос отправлен, но ответ не получен вовремя."
              : "За отведённое время страница не отправила запрос.",
          ),
        ),
      deadline,
    );
    for (const [name, handler] of listeners) page.on(name, handler);
    signal.addEventListener("abort", abort, { once: true });
    if (signal.aborted) return abort();
    Promise.resolve()
      .then(() => {
        if (!settled) return submit();
      })
      .catch(() =>
        finish(
          false,
          new DiagnosticError(
            1004,
            "submit",
            "Страница не смогла отправить запрос.",
          ),
        ),
      );
  });
}
