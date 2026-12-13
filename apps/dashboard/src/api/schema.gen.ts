export interface paths {
    "/health": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** @description **呼叫方式**：不需登入　**限流**：不限 */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["Ok"];
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/version": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * @description The release this API runs (null in development).
         *
         *     **呼叫方式**：瀏覽器、Keyway CLI、API 權杖（`profile:read`）　**限流**：不限
         */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["KeywayVersion"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/auth/email": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * @description Whether email codes are on, and the Turnstile site key for email or device sign-in (null when it needs none).
         *
         *     **呼叫方式**：不需登入　**限流**：不限
         */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["EmailSignIn"];
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/auth/email/start": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * @description Sends a sign-in code when the account exists. The answer is the same either way, also when this address or account must wait. With Turnstile on, send the token in `X-Keyway-Challenge` (403 `challenge_required` without one).
         *
         *     **呼叫方式**：瀏覽器　**限流**：每 10 分鐘 30 次（每個來源 IP）
         */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            /** @description OK */
            requestBody?: {
                content: {
                    "application/json": components["schemas"]["StartEmail"];
                };
            };
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["Ok"];
                    };
                };
                /** @description OK */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description 被限流：等 `Retry-After` 秒後再試。 */
                429: {
                    headers: {
                        /** @description 幾秒後可以再試。 */
                        "Retry-After"?: number;
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @example rate_limited */
                            error: string;
                            retryAfter: number;
                        };
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/auth/email/verify": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** @description **呼叫方式**：瀏覽器　**限流**：每 10 分鐘 60 次（每個來源 IP） */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            /** @description OK */
            requestBody?: {
                content: {
                    "application/json": components["schemas"]["VerifyEmail"];
                };
            };
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["User"];
                    };
                };
                /** @description OK */
                202: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["MfaRequired"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description 被限流：等 `Retry-After` 秒後再試。 */
                429: {
                    headers: {
                        /** @description 幾秒後可以再試。 */
                        "Retry-After"?: number;
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @example rate_limited */
                            error: string;
                            retryAfter: number;
                        };
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/auth/logout": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * @description Signs this browser out: the session ends (its app sessions with it), this browser's push subscriptions of that sign-in are forgotten, and every sign-in cookie is cleared.
         *
         *     **呼叫方式**：瀏覽器　**限流**：不限
         */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["Ok"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/gateway/sign-in": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * @description What the sign-in chooser shows for a flow token.
         *
         *     **呼叫方式**：外部人員　**限流**：不限
         */
        get: {
            parameters: {
                query: {
                    f: string;
                };
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["GuestSignInInfo"];
                    };
                };
                /** @description OK */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/gateway/sign-in/external/start": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * @description Sends a code and a link to the email, or a neutral notice when it cannot get in. The answer is the same either way, also when this address must wait. With Turnstile on, send the token in `X-Keyway-Challenge` (403 `challenge_required` without one).
         *
         *     **呼叫方式**：外部人員　**限流**：每 10 分鐘 10 次（每個來源 IP）
         */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            /** @description OK */
            requestBody?: {
                content: {
                    "application/json": {
                        f: string;
                        email: string;
                    };
                };
            };
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["GuestCodeSent"];
                    };
                };
                /** @description OK */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description 被限流：等 `Retry-After` 秒後再試。 */
                429: {
                    headers: {
                        /** @description 幾秒後可以再試。 */
                        "Retry-After"?: number;
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @example rate_limited */
                            error: string;
                            retryAfter: number;
                        };
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/gateway/sign-in/external/verify": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** @description **呼叫方式**：外部人員　**限流**：每 10 分鐘 30 次（每個來源 IP） */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            /** @description OK */
            requestBody?: {
                content: {
                    "application/json": {
                        f: string;
                        code: string;
                        /** @description Seconds to stay signed in; 0 is 「只在這次」. */
                        stay: number;
                    };
                };
            };
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["GuestNext"];
                    };
                };
                /** @description OK */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["GuestCodeError"];
                    };
                };
                /** @description 被限流：等 `Retry-After` 秒後再試。 */
                429: {
                    headers: {
                        /** @description 幾秒後可以再試。 */
                        "Retry-After"?: number;
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @example rate_limited */
                            error: string;
                            retryAfter: number;
                        };
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/gateway/sign-in/link": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * @description The emailed link's page. Reading it changes nothing (mail scanners open links).
         *
         *     **呼叫方式**：外部人員　**限流**：不限
         */
        get: {
            parameters: {
                query: {
                    token: string;
                };
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["GuestLinkInfo"];
                    };
                };
                /** @description OK */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/gateway/sign-in/external/link": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * @description Continues with the emailed link; only in the browser that asked for it.
         *
         *     **呼叫方式**：外部人員　**限流**：每 10 分鐘 30 次（每個來源 IP）
         */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            /** @description OK */
            requestBody?: {
                content: {
                    "application/json": {
                        token: string;
                        /** @description Seconds to stay signed in; 0 is 「只在這次」. */
                        stay: number;
                    };
                };
            };
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["GuestNext"];
                    };
                };
                /** @description OK */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description 被限流：等 `Retry-After` 秒後再試。 */
                429: {
                    headers: {
                        /** @description 幾秒後可以再試。 */
                        "Retry-After"?: number;
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @example rate_limited */
                            error: string;
                            retryAfter: number;
                        };
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/gateway/sign-in/external/continue": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * @description For a guest already signed in on this browser: into the app, the name step or the request step. With `name`, saves it first (null skips an optional name).
         *
         *     **呼叫方式**：外部人員　**限流**：不限
         */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            /** @description OK */
            requestBody?: {
                content: {
                    "application/json": {
                        f: string;
                        name?: string | null;
                    };
                };
            };
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["GuestNext"];
                    };
                };
                /** @description OK */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/gateway/sign-in/external/request": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * @description Asks the app owner for access, or the administrators when no owner can decide.
         *
         *     **呼叫方式**：外部人員　**限流**：每小時 20 次（每個來源 IP）
         */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            /** @description OK */
            requestBody?: {
                content: {
                    "application/json": {
                        f: string;
                        message: string | null;
                    };
                };
            };
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["Ok"];
                    };
                };
                /** @description OK */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                409: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description 被限流：等 `Retry-After` 秒後再試。 */
                429: {
                    headers: {
                        /** @description 幾秒後可以再試。 */
                        "Retry-After"?: number;
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @example rate_limited */
                            error: string;
                            retryAfter: number;
                        };
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/guest/me": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * @description The external person signed in on this browser, and the apps they may open.
         *
         *     **呼叫方式**：外部人員　**限流**：不限
         */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["GuestMe"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/guest/sign-out": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * @description Signs the guest out here and in every app they opened from this sign-in.
         *
         *     **呼叫方式**：外部人員　**限流**：不限
         */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["Ok"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/auth/passkey/options": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** @description **呼叫方式**：瀏覽器　**限流**：每分鐘 600 次（每個來源 IP） */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["PasskeyOptions"];
                    };
                };
                /** @description 被限流：等 `Retry-After` 秒後再試。 */
                429: {
                    headers: {
                        /** @description 幾秒後可以再試。 */
                        "Retry-After"?: number;
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @example rate_limited */
                            error: string;
                            retryAfter: number;
                        };
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/auth/passkey/verify": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * @description Signs in with a Passkey.
         *
         *     **呼叫方式**：瀏覽器　**限流**：不限
         */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            /** @description OK */
            requestBody?: {
                content: {
                    "application/json": components["schemas"]["PasskeyAssertion"];
                };
            };
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["User"];
                    };
                };
                /** @description OK */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/auth/mfa/verify": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** @description **呼叫方式**：瀏覽器　**限流**：每小時 10 次（每人） */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            /** @description OK */
            requestBody?: {
                content: {
                    "application/json": components["schemas"]["MfaVerify"];
                };
            };
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["User"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description 被限流：等 `Retry-After` 秒後再試。 */
                429: {
                    headers: {
                        /** @description 幾秒後可以再試。 */
                        "Retry-After"?: number;
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @example rate_limited */
                            error: string;
                            retryAfter: number;
                        };
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/auth/oauth/providers": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** @description **呼叫方式**：不需登入　**限流**：不限 */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["OAuthProvider"][];
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/auth/oauth/{provider}/start": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** @description **呼叫方式**：瀏覽器　**限流**：每 10 分鐘 30 次（每個來源 IP） */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    provider: "github" | "discord";
                };
                cookie?: never;
            };
            /** @description OK */
            requestBody?: {
                content: {
                    "application/json": components["schemas"]["StartOAuth"];
                };
            };
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["OAuthRedirect"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                409: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description 被限流：等 `Retry-After` 秒後再試。 */
                429: {
                    headers: {
                        /** @description 幾秒後可以再試。 */
                        "Retry-After"?: number;
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @example rate_limited */
                            error: string;
                            retryAfter: number;
                        };
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/admin/users/{id}/invite-link": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * @description Whether the account has an open invite link. The link itself is shown once.
         *
         *     **呼叫方式**：瀏覽器　**限流**：不限
         */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    id: string;
                };
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["OpenInvite"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        put?: never;
        /**
         * @description Issues a new single-use link and revokes the previous one. For an active account it is a recovery link that adds a sign-in method, so it needs a recent sign-in. With `sendEmail` the link is also mailed to the account's own address.
         *
         *     **呼叫方式**：瀏覽器　**限流**：每小時 20 次（每人）
         */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    id: string;
                };
                cookie?: never;
            };
            /** @description OK */
            requestBody?: {
                content: {
                    "application/json": components["schemas"]["IssueInvite"];
                };
            };
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["InviteLink"];
                    };
                };
                /** @description OK */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description 被限流：等 `Retry-After` 秒後再試。 */
                429: {
                    headers: {
                        /** @description 幾秒後可以再試。 */
                        "Retry-After"?: number;
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @example rate_limited */
                            error: string;
                            retryAfter: number;
                        };
                    };
                };
            };
        };
        /** @description **呼叫方式**：瀏覽器　**限流**：不限 */
        delete: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    id: string;
                };
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["Ok"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/invite/{token}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * @description Public. Whose account an open link is for; 404 when used, revoked or expired.
         *
         *     **呼叫方式**：不需登入　**限流**：不限
         */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    token: string;
                };
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["Invitation"];
                    };
                };
                /** @description OK */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                429: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/invite/{token}/passkey/options": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** @description **呼叫方式**：不需登入　**限流**：不限 */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    token: string;
                };
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["PasskeyOptions"];
                    };
                };
                /** @description OK */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                429: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/invite/{token}/passkey/verify": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * @description Stores the Passkey, uses up the link, activates the account and signs in.
         *
         *     **呼叫方式**：不需登入　**限流**：不限
         */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    token: string;
                };
                cookie?: never;
            };
            /** @description OK */
            requestBody?: {
                content: {
                    "application/json": {
                        /** Format: uuid */
                        challengeId: string;
                        credential: {
                            id: string;
                            rawId: string;
                            /** @enum {string} */
                            type: "public-key";
                            response: {
                                clientDataJSON: string;
                                attestationObject?: string;
                                authenticatorData?: string;
                                signature?: string;
                                transports?: string[];
                            } & {
                                [key: string]: unknown;
                            };
                            clientExtensionResults: {
                                [key: string]: unknown;
                            };
                        } & {
                            [key: string]: unknown;
                        };
                    };
                };
            };
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["User"];
                    };
                };
                /** @description OK */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                429: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/me": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** @description **呼叫方式**：瀏覽器、Keyway CLI、API 權杖（`profile:read`）　**限流**：不限 */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["Me"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/me/sessions": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** @description **呼叫方式**：瀏覽器、Keyway CLI、API 權杖（`profile:read`）　**限流**：不限 */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["Session"][];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/me/sessions/revoke-all": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** @description **呼叫方式**：瀏覽器　**限流**：不限 */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["Ok"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/me/sessions/{id}/revoke": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** @description **呼叫方式**：瀏覽器　**限流**：不限 */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    id: string;
                };
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["Ok"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/me/username": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** @description **呼叫方式**：瀏覽器　**限流**：不限 */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            /** @description OK */
            requestBody?: {
                content: {
                    "application/json": components["schemas"]["ChangeUsername"];
                };
            };
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["Ok"];
                    };
                };
                /** @description OK */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                409: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/admin/users/{id}/username": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        /** @description **呼叫方式**：瀏覽器　**限流**：不限 */
        patch: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    id: string;
                };
                cookie?: never;
            };
            /** @description OK */
            requestBody?: {
                content: {
                    "application/json": components["schemas"]["ChangeUsername"];
                };
            };
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["Ok"];
                    };
                };
                /** @description OK */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                409: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        trace?: never;
    };
    "/api/v1/me/email": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * @description The unexpired change requested from this browser session.
         *
         *     **呼叫方式**：瀏覽器　**限流**：不限
         */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["EmailChangePending"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        put?: never;
        /**
         * @description Requires a recent Passkey or TOTP verification. Sends an eight-digit code to the new address. The account is unchanged until verified in this session.
         *
         *     **呼叫方式**：瀏覽器　**限流**：不限
         */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            /** @description OK */
            requestBody?: {
                content: {
                    "application/json": components["schemas"]["EmailChangeRequest"];
                };
            };
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["EmailChangeStarted"];
                    };
                };
                /** @description OK */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                409: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                429: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                502: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/me/email/verify": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * @description Proves the new mailbox and ends all other browser sessions. Requests expire after ten minutes or five attempts.
         *
         *     **呼叫方式**：瀏覽器　**限流**：不限
         */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            /** @description OK */
            requestBody?: {
                content: {
                    "application/json": {
                        code: string;
                    };
                };
            };
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["EmailChanged"];
                    };
                };
                /** @description OK */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                409: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/me/client-errors": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** @description **呼叫方式**：瀏覽器　**限流**：每分鐘 5 次（每人） */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody: {
                content: {
                    "application/json": {
                        /** @enum {string} */
                        route: "/" | "/account" | "/account/nas" | "/account/notifications" | "/account/app-consents" | "/notifications" | "/announcements" | "/status" | "/security" | "/security/passkeys" | "/security/authenticator" | "/security/linked" | "/security/sessions" | "/security/tokens" | "/services/apps" | "/services/routes" | "/admin" | "/admin/users" | "/admin/apps" | "/admin/routes" | "/admin/nas" | "/admin/tokens" | "/admin/notifications" | "/admin/roles" | "/admin/sign-in" | "/admin/sync" | "/admin/audit" | "/docs/gateway";
                        /** @enum {string} */
                        code: "chunk_fetch_failed" | "syntax_error" | "uninitialized_binding" | "undefined_reference" | "render_failed";
                        /** @enum {string} */
                        errorName: "Error" | "TypeError" | "ReferenceError" | "SyntaxError" | "other";
                        build: string | null;
                        asset: string | null;
                        online: boolean;
                    };
                };
            };
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["Ok"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description 被限流：等 `Retry-After` 秒後再試。 */
                429: {
                    headers: {
                        /** @description 幾秒後可以再試。 */
                        "Retry-After"?: number;
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @example rate_limited */
                            error: string;
                            retryAfter: number;
                        };
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/me/client-diagnostics": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * @description A slow or stalled request seen by the dashboard (at most 20 a minute per person), kept in the audit log as dashboard.slow_request.
         *
         *     **呼叫方式**：瀏覽器　**限流**：每分鐘 20 次（每人）
         */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody: {
                content: {
                    "application/json": components["schemas"]["ClientSlowRequest"];
                };
            };
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["Ok"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description 被限流：等 `Retry-After` 秒後再試。 */
                429: {
                    headers: {
                        /** @description 幾秒後可以再試。 */
                        "Retry-After"?: number;
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @example rate_limited */
                            error: string;
                            retryAfter: number;
                        };
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/me/passkeys": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** @description **呼叫方式**：瀏覽器　**限流**：不限 */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["Passkey"][];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/me/passkeys/{id}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        /** @description **呼叫方式**：瀏覽器　**限流**：不限 */
        patch: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    id: string;
                };
                cookie?: never;
            };
            /** @description OK */
            requestBody?: {
                content: {
                    "application/json": components["schemas"]["RenamePasskey"];
                };
            };
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["Passkey"];
                    };
                };
                /** @description OK */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        trace?: never;
    };
    "/api/v1/me/passkeys/{id}/revoke": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** @description **呼叫方式**：瀏覽器　**限流**：不限 */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    id: string;
                };
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["Ok"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/me/passkeys/options": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** @description **呼叫方式**：瀏覽器　**限流**：不限 */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["PasskeyOptions"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/me/passkeys/verify": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** @description **呼叫方式**：瀏覽器　**限流**：不限 */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            /** @description OK */
            requestBody?: {
                content: {
                    "application/json": {
                        /** Format: uuid */
                        challengeId: string;
                        credential: {
                            id: string;
                            rawId: string;
                            /** @enum {string} */
                            type: "public-key";
                            response: {
                                clientDataJSON: string;
                                attestationObject?: string;
                                authenticatorData?: string;
                                signature?: string;
                                transports?: string[];
                            } & {
                                [key: string]: unknown;
                            };
                            clientExtensionResults: {
                                [key: string]: unknown;
                            };
                        } & {
                            [key: string]: unknown;
                        };
                    };
                };
            };
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["Passkey"];
                    };
                };
                /** @description OK */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/me/identities": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** @description **呼叫方式**：瀏覽器　**限流**：不限 */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["LinkedIdentity"][];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/me/identities/{provider}/unlink": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** @description **呼叫方式**：瀏覽器　**限流**：不限 */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    provider: "github" | "discord";
                };
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["Ok"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/me/mfa": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** @description **呼叫方式**：瀏覽器　**限流**：不限 */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["MfaStatus"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/me/mfa/totp/setup": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** @description **呼叫方式**：瀏覽器　**限流**：不限 */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["TotpSetup"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                409: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                503: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/me/mfa/totp/confirm": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** @description **呼叫方式**：瀏覽器　**限流**：不限 */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            /** @description OK */
            requestBody?: {
                content: {
                    "application/json": components["schemas"]["TotpCode"];
                };
            };
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["RecoveryCodes"];
                    };
                };
                /** @description OK */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                503: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/me/mfa/totp/disable": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** @description **呼叫方式**：瀏覽器　**限流**：不限 */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["Ok"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/me/mfa/recovery-codes": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** @description **呼叫方式**：瀏覽器　**限流**：不限 */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["RecoveryCodes"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                409: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/me/app-consents": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** @description **呼叫方式**：瀏覽器　**限流**：不限 */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["AppConsent"][];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/me/app-consents/{id}/revoke": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** @description **呼叫方式**：瀏覽器　**限流**：不限 */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    id: string;
                };
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["Ok"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/me/reauth": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** @description **呼叫方式**：瀏覽器　**限流**：不限 */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ReauthStatus"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/me/reauth/email/start": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** @description **呼叫方式**：瀏覽器　**限流**：不限 */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["Ok"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                429: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                502: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/me/reauth/email/verify": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** @description **呼叫方式**：瀏覽器　**限流**：不限 */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            /** @description OK */
            requestBody?: {
                content: {
                    "application/json": components["schemas"]["ReauthEmail"];
                };
            };
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ReauthResult"];
                    };
                };
                /** @description OK */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/me/reauth/passkey/options": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** @description **呼叫方式**：瀏覽器　**限流**：不限 */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["PasskeyOptions"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                429: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/me/reauth/passkey/verify": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * @description 確認是你本人 with a Passkey.
         *
         *     **呼叫方式**：瀏覽器　**限流**：不限
         */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            /** @description OK */
            requestBody?: {
                content: {
                    "application/json": components["schemas"]["PasskeyAssertion"];
                };
            };
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ReauthResult"];
                    };
                };
                /** @description OK */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/me/reauth/mfa/verify": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** @description **呼叫方式**：瀏覽器　**限流**：不限 */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            /** @description OK */
            requestBody?: {
                content: {
                    "application/json": components["schemas"]["ReauthMfa"];
                };
            };
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ReauthResult"];
                    };
                };
                /** @description OK */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                429: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/me/personal-prefix": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** @description **呼叫方式**：瀏覽器　**限流**：不限 */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["PersonalPrefix"];
                    };
                };
                /** @description OK */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        /** @description **呼叫方式**：瀏覽器　**限流**：不限 */
        patch: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            /** @description OK */
            requestBody?: {
                content: {
                    "application/json": components["schemas"]["PersonalPrefixChange"];
                };
            };
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["PersonalPrefixChanged"];
                    };
                };
                /** @description OK */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                409: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                422: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                429: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        trace?: never;
    };
    "/api/v1/me/personal-prefix/preview": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** @description **呼叫方式**：瀏覽器　**限流**：不限 */
        get: {
            parameters: {
                query: {
                    /** @description A DNS label: a-z, 0-9 and inner dashes, at most 63 characters. */
                    prefix: string;
                };
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["PersonalPrefixPreview"];
                    };
                };
                /** @description OK */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/admin/users/{id}/personal-prefix": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** @description **呼叫方式**：瀏覽器　**限流**：不限 */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    id: string;
                };
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["PersonalPrefix"];
                    };
                };
                /** @description OK */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        /** @description **呼叫方式**：瀏覽器　**限流**：不限 */
        patch: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    id: string;
                };
                cookie?: never;
            };
            /** @description OK */
            requestBody?: {
                content: {
                    "application/json": components["schemas"]["PersonalPrefixChange"];
                };
            };
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["PersonalPrefixChanged"];
                    };
                };
                /** @description OK */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                409: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                422: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                429: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        trace?: never;
    };
    "/api/v1/admin/users/{id}/personal-prefix/preview": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** @description **呼叫方式**：瀏覽器　**限流**：不限 */
        get: {
            parameters: {
                query: {
                    /** @description A DNS label: a-z, 0-9 and inner dashes, at most 63 characters. */
                    prefix: string;
                };
                header?: never;
                path: {
                    id: string;
                };
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["PersonalPrefixPreview"];
                    };
                };
                /** @description OK */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/admin/personal-prefixes": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** @description **呼叫方式**：瀏覽器　**限流**：不限 */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["PersonalPrefixOverview"];
                    };
                };
                /** @description OK */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/admin/personal-prefixes/{prefix}/release": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** @description **呼叫方式**：瀏覽器　**限流**：不限 */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    /** @description A DNS label: a-z, 0-9 and inner dashes, at most 63 characters. */
                    prefix: string;
                };
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["Ok"];
                    };
                };
                /** @description OK */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                409: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/admin/app-routes/{id}/heartbeat": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * @description Keeps a leased route alive and records when its computer was last seen. A TEMPORARY lease is extended to 120 s from now. 410 means the route was deleted (on the web, by a CLI, or because its lease expired), so the caller must stop rather than create it again; 409 not_leased means it is no longer leased.
         *
         *     **呼叫方式**：瀏覽器、Keyway CLI、API 權杖（`apps:write`）　**限流**：不限
         */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    id: string;
                };
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["AppRouteLease"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                409: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                410: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["AppRouteGone"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/admin/app-routes/publish": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * @deprecated
         * @description Deprecated no-op, kept so older CLIs keep working: every route change takes effect when it is saved. Answers with the current configuration version (compiling first when a deployment setting changed).
         *
         *     **呼叫方式**：瀏覽器、Keyway CLI、API 權杖（`apps:write`）　**限流**：不限
         */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            /** @description OK */
            requestBody?: {
                content: {
                    "application/json": components["schemas"]["PublishGatewayConfig"];
                };
            };
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["PublishedGatewayConfig"];
                    };
                };
                /** @description OK */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/admin/app-routes": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** @description **呼叫方式**：瀏覽器、Keyway CLI、API 權杖（`apps:read`）　**限流**：不限 */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["AppRoutesOverview"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        put?: never;
        /**
         * @description Creates the route and its app entry; it takes effect at once (the gateway configuration is compiled in the same transaction). New routes default to the WAN ingress; while WAN is not set up at a gateway, that gateway reports the route as `wan_disabled` instead of refusing anything else.
         *
         *     **呼叫方式**：瀏覽器、Keyway CLI、API 權杖（`apps:write`）　**限流**：不限
         */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            /** @description OK */
            requestBody?: {
                content: {
                    "application/json": components["schemas"]["AppRouteInput"];
                };
            };
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["AppRouteChanged"];
                    };
                };
                /** @description OK */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                409: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                422: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["GatewayConfigInvalid"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/admin/app-routes/{id}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        /**
         * @description Changes the fields sent; the change takes effect at once. With an older `expectedRevision` the save still goes through when nobody changed the same fields since (fields sent unchanged are ignored); otherwise 409 names the fields and who changed them. 422 when the gateway configuration would become invalid; nothing is saved then.
         *
         *     **呼叫方式**：瀏覽器、Keyway CLI、API 權杖（`apps:write`）　**限流**：不限
         */
        patch: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    id: string;
                };
                cookie?: never;
            };
            /** @description OK */
            requestBody?: {
                content: {
                    "application/json": components["schemas"]["UpdateAppRoute"];
                };
            };
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["AppRouteChanged"];
                    };
                };
                /** @description OK */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                409: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["AppRouteConflict"] | components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                422: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["GatewayConfigInvalid"];
                    };
                };
            };
        };
        trace?: never;
    };
    "/api/v1/admin/app-routes/{id}/delete": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * @description Deletes the route and its entry. A linked sign-in app stays (unlinked) unless deleteSso is set; deleting it needs the right to manage that app too. Like every change it takes effect at once.
         *
         *     **呼叫方式**：瀏覽器、Keyway CLI、API 權杖（`apps:write`）　**限流**：不限
         */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    id: string;
                };
                cookie?: never;
            };
            /** @description OK */
            requestBody?: {
                content: {
                    "application/json": components["schemas"]["DeleteAppRoute"];
                };
            };
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["RouteDeleted"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/admin/app-routes/custom-host-check": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * @description Checks an operator-listed host against the WAN address using the deployment resolver. Does not write DNS or route state.
         *
         *     **呼叫方式**：瀏覽器　**限流**：每分鐘 20 次（每人）
         */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            /** @description OK */
            requestBody?: {
                content: {
                    "application/json": components["schemas"]["CustomHostCheckInput"];
                };
            };
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["CustomHostCheck"];
                    };
                };
                /** @description OK */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                409: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description 被限流：等 `Retry-After` 秒後再試。 */
                429: {
                    headers: {
                        /** @description 幾秒後可以再試。 */
                        "Retry-After"?: number;
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @example rate_limited */
                            error: string;
                            retryAfter: number;
                        };
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/admin/app-routes/networks": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** @description **呼叫方式**：瀏覽器　**限流**：不限 */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            /** @description OK */
            requestBody?: {
                content: {
                    "application/json": components["schemas"]["UpstreamNetworkInput"];
                };
            };
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["UpstreamNetwork"];
                    };
                };
                /** @description OK */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                409: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                422: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/admin/app-routes/networks/{id}/deletion": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * @description What removing this approved network changes. Nothing changes.
         *
         *     **呼叫方式**：瀏覽器　**限流**：不限
         */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    id: string;
                };
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["UpstreamNetworkDeletion"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/admin/app-routes/networks/{id}/delete": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * @description Removes an approved network, never refused while routes use it: routes no other network covers stay saved but are left out of the gateway configuration (sync status network_not_approved), as GET …/deletion lists.
         *
         *     **呼叫方式**：瀏覽器　**限流**：不限
         */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    id: string;
                };
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["UpstreamNetworkRemoved"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                422: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/gateway-agent/report": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** @description **呼叫方式**：閘道代理　**限流**：不限 */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            /** @description OK */
            requestBody?: {
                content: {
                    "application/json": components["schemas"]["GatewayAgentReport"];
                };
            };
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["Ok"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/admin/app-routes/probe": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * @description Queues a reachability check of an upstream (validated like a route upstream) for every online gateway. Limited to 10 per minute per person and 60 per minute in all.
         *
         *     **呼叫方式**：瀏覽器、Keyway CLI、API 權杖（`apps:write`）　**限流**：不限
         */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            /** @description OK */
            requestBody?: {
                content: {
                    "application/json": components["schemas"]["GatewayProbeInput"];
                };
            };
            responses: {
                /** @description Queued */
                202: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["GatewayProbeAccepted"];
                    };
                };
                /** @description OK */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                429: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["GatewayProbeRateLimited"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/admin/app-routes/probe/{id}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * @description A probe's results; only the person who queued it, or an administrator.
         *
         *     **呼叫方式**：瀏覽器、Keyway CLI、API 權杖（`apps:write`）　**限流**：不限
         */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    id: string;
                };
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["GatewayProbe"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/admin/app-routes/{id}/history": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * @description The route's revisions, newest first, 20 at a time (up to 50 are kept, for 180 days).
         *
         *     **呼叫方式**：瀏覽器、Keyway CLI、API 權杖（`apps:read`）　**限流**：不限
         */
        get: {
            parameters: {
                query?: {
                    /** @description `nextCursor` of the previous page: revisions older than this one. */
                    cursor?: string;
                };
                header?: never;
                path: {
                    id: string;
                };
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["AppRouteHistory"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/admin/app-routes/{id}/revert": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * @description 復原 and 還原成這個版本: puts the fields changed after `toRevision` back as they were then, as a new revision that takes effect at once. Validated again like any change (networks and blocks may have changed since). 409 when the route is no longer at `expectedRevision`.
         *
         *     **呼叫方式**：瀏覽器、Keyway CLI、API 權杖（`apps:write`）　**限流**：不限
         */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    id: string;
                };
                cookie?: never;
            };
            /** @description OK */
            requestBody?: {
                content: {
                    "application/json": components["schemas"]["RevertAppRoute"];
                };
            };
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["AppRouteChanged"];
                    };
                };
                /** @description OK */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                409: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["AppRouteConflict"] | components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                422: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["GatewayConfigInvalid"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/admin/app-routes/sync": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * @description Where the gateways stand: the newest configuration version and access generation, and what each agent acked. With `since` (a previous `cursor`) it waits up to 20 s for a change and answers 204 when there was none.
         *
         *     **呼叫方式**：瀏覽器　**限流**：不限
         */
        get: {
            parameters: {
                query?: {
                    since?: string;
                };
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["GatewaySync"];
                    };
                };
                /** @description Nothing changed while waiting */
                204: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content?: never;
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/admin/app-routes/{id}/service-tokens": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** @description **呼叫方式**：瀏覽器　**限流**：不限 */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    id: string;
                };
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["RouteServiceTokens"];
                    };
                };
                /** @description OK */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        put?: never;
        /**
         * @description Creates a service token for this route; the secret is shown once.
         *
         *     **呼叫方式**：瀏覽器　**限流**：不限
         */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    id: string;
                };
                cookie?: never;
            };
            /** @description OK */
            requestBody?: {
                content: {
                    "application/json": components["schemas"]["NewRouteServiceToken"];
                };
            };
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["CreatedAccessToken"];
                    };
                };
                /** @description OK */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                429: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/admin/app-routes/{id}/service-tokens/{tokenId}/rotate": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** @description **呼叫方式**：瀏覽器　**限流**：每小時 30 次（每人） */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    id: string;
                    tokenId: string;
                };
                cookie?: never;
            };
            /** @description OK */
            requestBody?: {
                content: {
                    "application/json": components["schemas"]["RotateAccessToken"];
                };
            };
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["CreatedAccessToken"];
                    };
                };
                /** @description OK */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description 被限流：等 `Retry-After` 秒後再試。 */
                429: {
                    headers: {
                        /** @description 幾秒後可以再試。 */
                        "Retry-After"?: number;
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @example rate_limited */
                            error: string;
                            retryAfter: number;
                        };
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/admin/app-routes/{id}/service-tokens/{tokenId}/revoke-previous": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** @description **呼叫方式**：瀏覽器　**限流**：每小時 30 次（每人） */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    id: string;
                    tokenId: string;
                };
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["Ok"];
                    };
                };
                /** @description OK */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                409: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description 被限流：等 `Retry-After` 秒後再試。 */
                429: {
                    headers: {
                        /** @description 幾秒後可以再試。 */
                        "Retry-After"?: number;
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @example rate_limited */
                            error: string;
                            retryAfter: number;
                        };
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/admin/app-routes/{id}/service-tokens/{tokenId}/revoke": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** @description **呼叫方式**：瀏覽器　**限流**：不限 */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    id: string;
                    tokenId: string;
                };
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["Ok"];
                    };
                };
                /** @description OK */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/admin/app-routes/{id}/access-preview": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * @description What the gateway would decide for this person, path and method right now, with the reasons in order. Uses the same rule matcher as the gateway.
         *
         *     **呼叫方式**：瀏覽器、Keyway CLI、API 權杖（`apps:read`）　**限流**：不限
         */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    id: string;
                };
                cookie?: never;
            };
            /** @description OK */
            requestBody?: {
                content: {
                    "application/json": components["schemas"]["AccessPreviewInput"];
                };
            };
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["AccessPreview"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/admin/app-routes/{id}/sessions/revoke": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * @description 「登出所有人」: ends every member and external person's session on this app at once; they sign in again on the next visit.
         *
         *     **呼叫方式**：瀏覽器、Keyway CLI、API 權杖（`apps:write`）　**限流**：不限
         */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    id: string;
                };
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["RouteSessionsRevoked"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/admin/app-routes/{id}/externals": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** @description **呼叫方式**：瀏覽器、Keyway CLI、API 權杖（`guests:write`）　**限流**：不限 */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    id: string;
                };
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["RouteExternals"];
                    };
                };
                /** @description OK */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        /**
         * @description External people's sign-in settings for the route; the stay is at most 30 days.
         *
         *     **呼叫方式**：瀏覽器、Keyway CLI、API 權杖（`guests:write`）　**限流**：不限
         */
        put: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    id: string;
                };
                cookie?: never;
            };
            /** @description OK */
            requestBody?: {
                content: {
                    "application/json": components["schemas"]["ExternalSettings"];
                };
            };
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["RouteExternals"];
                    };
                };
                /** @description OK */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/admin/app-routes/{id}/externals/patterns": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * @description Adds an allow or deny rule: `*@example.edu`, `*@*.example.edu` or one address. `*@*` and single-label domains are refused.
         *
         *     **呼叫方式**：瀏覽器、Keyway CLI、API 權杖（`guests:write`）　**限流**：不限
         */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    id: string;
                };
                cookie?: never;
            };
            /** @description OK */
            requestBody?: {
                content: {
                    "application/json": {
                        /** @enum {string} */
                        effect: "ALLOW" | "DENY";
                        pattern: string;
                        note?: string | null;
                    };
                };
            };
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["RouteExternals"];
                    };
                };
                /** @description OK */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                409: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/admin/app-routes/{id}/externals/patterns/{patternId}/delete": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** @description **呼叫方式**：瀏覽器、Keyway CLI、API 權杖（`guests:write`）　**限流**：不限 */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    id: string;
                    patternId: string;
                };
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["RouteExternals"];
                    };
                };
                /** @description OK */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/admin/app-routes/{id}/guests": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * @description The guest list: everyone admitted, by invitation, approval, pattern or by hand.
         *
         *     **呼叫方式**：瀏覽器、Keyway CLI、API 權杖（`guests:write`）　**限流**：不限
         */
        get: {
            parameters: {
                query?: {
                    status?: "all" | "active" | "expiring" | "expired" | "revoked";
                    q?: string;
                };
                header?: never;
                path: {
                    id: string;
                };
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["GuestList"];
                    };
                };
                /** @description OK */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        put?: never;
        /**
         * @description Adds people to the guest list, or invites them (`notify`: an email with the app's address). Someone already listed keeps their entry; a revoked one stays revoked until restored.
         *
         *     **呼叫方式**：瀏覽器、Keyway CLI、API 權杖（`guests:write`）　**限流**：每小時 20 次（每人）；每天 50 次（每個服務）
         */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    id: string;
                };
                cookie?: never;
            };
            /** @description OK */
            requestBody?: {
                content: {
                    "application/json": components["schemas"]["AddRouteGuests"];
                };
            };
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["GuestsAdded"];
                    };
                };
                /** @description OK */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description 被限流：等 `Retry-After` 秒後再試。 */
                429: {
                    headers: {
                        /** @description 幾秒後可以再試。 */
                        "Retry-After"?: number;
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @example rate_limited */
                            error: string;
                            retryAfter: number;
                        };
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/admin/app-routes/{id}/guests/{grantId}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        /** @description **呼叫方式**：瀏覽器、Keyway CLI、API 權杖（`guests:write`）　**限流**：不限 */
        patch: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    id: string;
                    grantId: string;
                };
                cookie?: never;
            };
            /** @description OK */
            requestBody?: {
                content: {
                    "application/json": components["schemas"]["UpdateRouteGuest"];
                };
            };
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["Ok"];
                    };
                };
                /** @description OK */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        trace?: never;
    };
    "/api/v1/admin/app-routes/{id}/guests/{grantId}/revoke": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * @description Revokes the guest: signed out at once, and kept as a denial (a pattern cannot let them back in).
         *
         *     **呼叫方式**：瀏覽器、Keyway CLI、API 權杖（`guests:write`）　**限流**：不限
         */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    id: string;
                    grantId: string;
                };
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["Ok"];
                    };
                };
                /** @description OK */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/admin/app-routes/{id}/guests/{grantId}/restore": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * @description Lets a revoked guest in again.
         *
         *     **呼叫方式**：瀏覽器、Keyway CLI、API 權杖（`guests:write`）　**限流**：不限
         */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    id: string;
                    grantId: string;
                };
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["Ok"];
                    };
                };
                /** @description OK */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/admin/app-routes/{id}/guests/{grantId}/sessions/revoke": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * @description Signs the guest out of this app on every device.
         *
         *     **呼叫方式**：瀏覽器、Keyway CLI、API 權杖（`guests:write`）　**限流**：不限
         */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    id: string;
                    grantId: string;
                };
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["Ok"];
                    };
                };
                /** @description OK */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/admin/app-routes/{id}/guests/{grantId}/delete": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * @description Removes the entry (and its sessions). A pattern may let the person in again; revoke to keep them out.
         *
         *     **呼叫方式**：瀏覽器、Keyway CLI、API 權杖（`guests:write`）　**限流**：不限
         */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    id: string;
                    grantId: string;
                };
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["Ok"];
                    };
                };
                /** @description OK */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/admin/app-routes/{id}/access-requests": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** @description **呼叫方式**：瀏覽器、Keyway CLI、API 權杖（`guests:write`）　**限流**：不限 */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    id: string;
                };
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["AccessRequestList"];
                    };
                };
                /** @description OK */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/admin/app-routes/{id}/access-requests/{requestId}/approve": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * @description Adds the person to the guest list and emails them the app's address.
         *
         *     **呼叫方式**：瀏覽器、Keyway CLI、API 權杖（`guests:write`）　**限流**：不限
         */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    id: string;
                    requestId: string;
                };
                cookie?: never;
            };
            /** @description OK */
            requestBody?: {
                content: {
                    "application/json": {
                        /** Format: date-time */
                        expiresAt?: string | null;
                    };
                };
            };
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["Ok"];
                    };
                };
                /** @description OK */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/admin/app-routes/{id}/access-requests/{requestId}/decline": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * @description Declines; the person may ask again after 7 days.
         *
         *     **呼叫方式**：瀏覽器、Keyway CLI、API 權杖（`guests:write`）　**限流**：不限
         */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    id: string;
                    requestId: string;
                };
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["Ok"];
                    };
                };
                /** @description OK */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/admin/route-drafts/options": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** @description **呼叫方式**：瀏覽器、Keyway CLI、API 權杖（`apps:read`）　**限流**：不限 */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ProxyRoutePlannerOptions"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/admin/route-drafts": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** @description **呼叫方式**：瀏覽器、Keyway CLI、API 權杖（`apps:read`）　**限流**：不限 */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ProxyRouteDraft"][];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        put?: never;
        /** @description **呼叫方式**：瀏覽器、Keyway CLI、API 權杖（`apps:write`）　**限流**：不限 */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            /** @description OK */
            requestBody?: {
                content: {
                    "application/json": components["schemas"]["ProxyRouteDraftInput"];
                };
            };
            responses: {
                /** @description OK */
                201: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ProxyRouteDraft"];
                    };
                };
                /** @description OK */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                409: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/admin/route-drafts/preview": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** @description **呼叫方式**：瀏覽器、Keyway CLI、API 權杖（`apps:read`）　**限流**：不限 */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            /** @description OK */
            requestBody?: {
                content: {
                    "application/json": components["schemas"]["PreviewProxyRouteDraft"];
                };
            };
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ProxyRouteDraftPreview"];
                    };
                };
                /** @description OK */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                409: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/admin/route-drafts/{id}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        /** @description **呼叫方式**：瀏覽器、Keyway CLI、API 權杖（`apps:write`）　**限流**：不限 */
        patch: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    id: string;
                };
                cookie?: never;
            };
            /** @description OK */
            requestBody?: {
                content: {
                    "application/json": components["schemas"]["UpdateProxyRouteDraft"];
                };
            };
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ProxyRouteDraft"];
                    };
                };
                /** @description OK */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                409: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        trace?: never;
    };
    "/api/v1/admin/apps/{id}/deletion": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * @description What deleting this app removes and what stays. Nothing changes.
         *
         *     **呼叫方式**：瀏覽器、Keyway CLI、API 權杖（`apps:read`）　**限流**：不限
         */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    id: string;
                };
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["AppDeletion"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/admin/apps/{id}/delete": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * @description Deletes the app with everything GET …/deletion lists. A route-backed app's route is deleted too, which takes effect at once like every route change.
         *
         *     **呼叫方式**：瀏覽器、Keyway CLI、API 權杖（`apps:write`）　**限流**：不限
         */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    id: string;
                };
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["AppDeleted"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/admin/app-routes/{id}/sso": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * @description Links an OIDC/SAML app to the route so both are one catalog entry. The app keeps its client and sign-in roles; it is no longer listed on its own.
         *
         *     **呼叫方式**：瀏覽器　**限流**：不限
         */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    id: string;
                };
                cookie?: never;
            };
            /** @description OK */
            requestBody?: {
                content: {
                    "application/json": components["schemas"]["RouteSsoLink"];
                };
            };
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["Ok"];
                    };
                };
                /** @description OK */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                409: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/admin/app-routes/{id}/sso/unlink": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * @description Separates the route and its sign-in app again; the app keeps its client and appears on its own.
         *
         *     **呼叫方式**：瀏覽器　**限流**：不限
         */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    id: string;
                };
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["Ok"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/me/directory-settings": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** @description **呼叫方式**：瀏覽器　**限流**：不限 */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["DirectorySettings"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        /** @description **呼叫方式**：瀏覽器　**限流**：不限 */
        put: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            /** @description OK */
            requestBody?: {
                content: {
                    "application/json": components["schemas"]["DirectorySettings"];
                };
            };
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["DirectorySettings"];
                    };
                };
                /** @description OK */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/apps": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** @description **呼叫方式**：瀏覽器、Keyway CLI、API 權杖（`apps:read`）　**限流**：不限 */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["DirectoryApplication"][];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/apps/{id}/favorite": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** @description **呼叫方式**：瀏覽器　**限流**：不限 */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    id: string;
                };
                cookie?: never;
            };
            /** @description OK */
            requestBody?: {
                content: {
                    "application/json": components["schemas"]["FavoriteApplication"];
                };
            };
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["Ok"];
                    };
                };
                /** @description OK */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/apps/{id}/opened": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** @description **呼叫方式**：瀏覽器　**限流**：不限 */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    id: string;
                };
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["Ok"];
                    };
                };
                /** @description OK */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/me/tab-bar": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        /** @description **呼叫方式**：瀏覽器　**限流**：不限 */
        put: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            /** @description OK */
            requestBody?: {
                content: {
                    "application/json": components["schemas"]["TabBarUpdate"];
                };
            };
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["TabBar"];
                    };
                };
                /** @description OK */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/cli/automation/challenge": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * @description A sign-in challenge for an automation test account's key (60 seconds). The answer is the same for an unknown account or key. Sign the `keyway.automation-login/1` document and redeem it with the `urn:keyway:params:oauth:grant-type:automation-key` grant.
         *
         *     **呼叫方式**：不需登入　**限流**：每分鐘 30 次（每人）
         */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            /** @description OK */
            requestBody?: {
                content: {
                    "application/json": components["schemas"]["AutomationChallengeRequest"];
                };
            };
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["AutomationChallenge"];
                    };
                };
                /** @description OK */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description 被限流：等 `Retry-After` 秒後再試。 */
                429: {
                    headers: {
                        /** @description 幾秒後可以再試。 */
                        "Retry-After"?: number;
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @example rate_limited */
                            error: string;
                            retryAfter: number;
                        };
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/admin/automation-accounts": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * @description Creates an automation test account with its public key. It is ACTIVE at once, has the address `<username>@automation.invalid` (never mailed) and signs in only with the key. An automation test account is never an administrator: the admin role is refused (409 automation_admin_not_allowed).
         *
         *     **呼叫方式**：瀏覽器　**限流**：每小時 120 次（每人）
         */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            /** @description OK */
            requestBody?: {
                content: {
                    "application/json": components["schemas"]["CreateAutomationAccount"];
                };
            };
            responses: {
                /** @description OK */
                201: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["CreatedAutomationAccount"];
                    };
                };
                /** @description OK */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                409: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description 被限流：等 `Retry-After` 秒後再試。 */
                429: {
                    headers: {
                        /** @description 幾秒後可以再試。 */
                        "Retry-After"?: number;
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @example rate_limited */
                            error: string;
                            retryAfter: number;
                        };
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/admin/automation-accounts/{id}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** @description **呼叫方式**：瀏覽器　**限流**：不限 */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    id: string;
                };
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["AutomationAccount"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/admin/automation-accounts/{id}/key": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        /**
         * @description Replaces the account's key. The old key stops at once and the account's sessions end.
         *
         *     **呼叫方式**：瀏覽器　**限流**：不限
         */
        put: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    id: string;
                };
                cookie?: never;
            };
            /** @description OK */
            requestBody?: {
                content: {
                    "application/json": components["schemas"]["AutomationKeyInput"];
                };
            };
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["AutomationKey"];
                    };
                };
                /** @description OK */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                409: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/admin/automation-accounts/{id}/revoke": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * @description Disables a test account permanently and revokes its key and sessions.
         *
         *     **呼叫方式**：瀏覽器　**限流**：每小時 120 次（每人）
         */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    id: string;
                };
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["User"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description 被限流：等 `Retry-After` 秒後再試。 */
                429: {
                    headers: {
                        /** @description 幾秒後可以再試。 */
                        "Retry-After"?: number;
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @example rate_limited */
                            error: string;
                            retryAfter: number;
                        };
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/cli/config": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * @description Public CLI bootstrap: OIDC issuer, the built-in client ID and the resource indicators to request.
         *
         *     **呼叫方式**：不需登入　**限流**：不限
         */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["CliConfig"];
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/me/cli-sessions": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * @description My active CLI sign-ins, newest first.
         *
         *     **呼叫方式**：瀏覽器、Keyway CLI　**限流**：不限
         */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["CliSessionList"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/me/cli-sessions/{id}/revoke": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * @description Ends one of my CLI sign-ins: its central session, and with it its access and refresh tokens, at once.
         *
         *     **呼叫方式**：瀏覽器、Keyway CLI　**限流**：不限
         */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    id: string;
                };
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["CliSessionRevoked"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/internal/alerts": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * @description Alertmanager webhook (version 4). Requires `Authorization: Bearer ALERTMANAGER_WEBHOOK_TOKEN`; 404 when no token is configured. Warning and critical alerts are remembered for 需要處理; a critical alert that starts firing becomes a 系統告警 notification for administrators, and its resolve updates that notification in place.
         *
         *     **呼叫方式**：Alertmanager　**限流**：不限
         */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["AlertWebhookResult"];
                    };
                };
                /** @description OK */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                413: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/admin/alerts/active": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * @description Alert groups with a warning or critical alert still firing, from the alert state; administrators only.
         *
         *     **呼叫方式**：瀏覽器　**限流**：不限
         */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ActiveAlerts"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/status/monitoring": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** @description **呼叫方式**：瀏覽器　**限流**：不限 */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ServiceMonitoring"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                503: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/status/incidents": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** @description **呼叫方式**：瀏覽器　**限流**：不限 */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["IncidentLog"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                503: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/status/monitoring/{id}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** @description **呼叫方式**：瀏覽器　**限流**：不限 */
        get: {
            parameters: {
                query?: {
                    range?: "24h" | "7d" | "30d";
                };
                header?: never;
                path: {
                    id: string;
                };
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ServiceDetail"];
                    };
                };
                /** @description OK */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                503: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/me/onboarding": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** @description **呼叫方式**：瀏覽器　**限流**：不限 */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["Onboarding"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        /** @description **呼叫方式**：瀏覽器　**限流**：不限 */
        put: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            /** @description OK */
            requestBody?: {
                content: {
                    "application/json": components["schemas"]["SaveOnboarding"];
                };
            };
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["Onboarding"];
                    };
                };
                /** @description OK */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                409: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/admin/roles": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * @description Team roles (newest first), then the fixed system roles.
         *
         *     **呼叫方式**：瀏覽器　**限流**：不限
         */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["Roles"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        put?: never;
        /**
         * @description Creates a team role. Its key is generated (`team:` and 8 hex digits) and never changes; the name may.
         *
         *     **呼叫方式**：瀏覽器　**限流**：不限
         */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            /** @description OK */
            requestBody?: {
                content: {
                    "application/json": components["schemas"]["RoleInput"];
                };
            };
            responses: {
                /** @description OK */
                201: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["Role"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                409: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/admin/roles/{id}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * @description A role with its members and their status.
         *
         *     **呼叫方式**：瀏覽器　**限流**：不限
         */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    id: string;
                };
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["RoleDetail"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        /**
         * @description Renames a team role (its key stays).
         *
         *     **呼叫方式**：瀏覽器　**限流**：每小時 120 次（每人）
         */
        patch: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    id: string;
                };
                cookie?: never;
            };
            /** @description OK */
            requestBody?: {
                content: {
                    "application/json": components["schemas"]["RoleInput"];
                };
            };
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["Ok"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                409: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description 被限流：等 `Retry-After` 秒後再試。 */
                429: {
                    headers: {
                        /** @description 幾秒後可以再試。 */
                        "Retry-After"?: number;
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @example rate_limited */
                            error: string;
                            retryAfter: number;
                        };
                    };
                };
            };
        };
        trace?: never;
    };
    "/api/v1/admin/roles/{id}/members": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * @description Puts a person in a team role. Revokes existing sessions.
         *
         *     **呼叫方式**：瀏覽器　**限流**：不限
         */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    id: string;
                };
                cookie?: never;
            };
            /** @description OK */
            requestBody?: {
                content: {
                    "application/json": components["schemas"]["RoleMemberInput"];
                };
            };
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["Ok"];
                    };
                };
                /** @description OK */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                409: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/admin/roles/{id}/members/{userId}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        post?: never;
        /**
         * @description Takes a person out of a team role; revokes existing sessions.
         *
         *     **呼叫方式**：瀏覽器　**限流**：不限
         */
        delete: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    id: string;
                    userId: string;
                };
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["Ok"];
                    };
                };
                /** @description OK */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                409: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/admin/roles/{id}/deletion": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * @description What deleting a team role changes: its members lose it; remove references before deleting it.
         *
         *     **呼叫方式**：瀏覽器　**限流**：不限
         */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    id: string;
                };
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["RoleDeletion"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                409: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/admin/roles/{id}/delete": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * @description Deletes a team role, as GET …/deletion describes. Referenced roles and system roles cannot be deleted.
         *
         *     **呼叫方式**：瀏覽器　**限流**：每小時 120 次（每人）
         */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    id: string;
                };
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["Ok"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                409: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description 被限流：等 `Retry-After` 秒後再試。 */
                429: {
                    headers: {
                        /** @description 幾秒後可以再試。 */
                        "Retry-After"?: number;
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @example rate_limited */
                            error: string;
                            retryAfter: number;
                        };
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/admin/users": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * @description Accounts, 50 per page. Filters combine; `total` counts every matching account. With `sort=name` or `oldest` the cursor still pages through the same order.
         *
         *     **呼叫方式**：瀏覽器　**限流**：不限
         */
        get: {
            parameters: {
                query?: {
                    query?: string;
                    before?: string;
                    status?: "PENDING" | "ACTIVE" | "DISABLED";
                    role?: string;
                    passkey?: "yes" | "no";
                    sort?: "newest" | "oldest" | "name";
                };
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["UserPage"];
                    };
                };
                /** @description OK */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        put?: never;
        /** @description **呼叫方式**：瀏覽器　**限流**：每小時 20 次（每人）；每小時 120 次（每人） */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            /** @description OK */
            requestBody?: {
                content: {
                    "application/json": components["schemas"]["CreateUser"];
                };
            };
            responses: {
                /** @description OK */
                201: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["CreatedUser"];
                    };
                };
                /** @description OK */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                409: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description 被限流：等 `Retry-After` 秒後再試。 */
                429: {
                    headers: {
                        /** @description 幾秒後可以再試。 */
                        "Retry-After"?: number;
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @example rate_limited */
                            error: string;
                            retryAfter: number;
                        };
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/admin/users/{id}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** @description **呼叫方式**：瀏覽器　**限流**：不限 */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    id: string;
                };
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["User"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        /** @description **呼叫方式**：瀏覽器　**限流**：每小時 120 次（每人） */
        patch: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    id: string;
                };
                cookie?: never;
            };
            /** @description OK */
            requestBody?: {
                content: {
                    "application/json": components["schemas"]["UpdateUser"];
                };
            };
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["User"];
                    };
                };
                /** @description OK */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                409: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description 被限流：等 `Retry-After` 秒後再試。 */
                429: {
                    headers: {
                        /** @description 幾秒後可以再試。 */
                        "Retry-After"?: number;
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @example rate_limited */
                            error: string;
                            retryAfter: number;
                        };
                    };
                };
            };
        };
        trace?: never;
    };
    "/api/v1/admin/users/{id}/email": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        /**
         * @description Administrators, with a recent sign-in. `expected` is the address the page showed; a different current address answers 409 concurrent_change.
         *
         *     **呼叫方式**：瀏覽器　**限流**：每小時 120 次（每人）
         */
        put: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    id: string;
                };
                cookie?: never;
            };
            /** @description OK */
            requestBody?: {
                content: {
                    "application/json": components["schemas"]["ChangeUserEmail"];
                };
            };
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["User"];
                    };
                };
                /** @description OK */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                409: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description 被限流：等 `Retry-After` 秒後再試。 */
                429: {
                    headers: {
                        /** @description 幾秒後可以再試。 */
                        "Retry-After"?: number;
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @example rate_limited */
                            error: string;
                            retryAfter: number;
                        };
                    };
                };
            };
        };
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/admin/users/{id}/deletion": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** @description **呼叫方式**：瀏覽器　**限流**：不限 */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    id: string;
                };
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["UserDeletion"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/admin/users/{id}/delete": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** @description **呼叫方式**：瀏覽器　**限流**：不限 */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    id: string;
                };
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["UserDeleted"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                409: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/admin/user-deletion-follow-ups": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * @description Oldest 100 unreviewed references. Reviewing a record never changes an external account.
         *
         *     **呼叫方式**：瀏覽器　**限流**：不限
         */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["UserDeletionFollowUps"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/admin/user-deletion-follow-ups/{id}/resolve": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** @description **呼叫方式**：瀏覽器　**限流**：不限 */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    id: string;
                };
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["Ok"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/admin/users/{id}/security": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** @description **呼叫方式**：瀏覽器　**限流**：不限 */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    id: string;
                };
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["UserSecurity"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/admin/users/{id}/mfa/reset": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** @description **呼叫方式**：瀏覽器　**限流**：每小時 120 次（每人） */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    id: string;
                };
                cookie?: never;
            };
            /** @description OK */
            requestBody?: {
                content: {
                    "application/json": components["schemas"]["ResetMfa"];
                };
            };
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["Ok"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                409: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description 被限流：等 `Retry-After` 秒後再試。 */
                429: {
                    headers: {
                        /** @description 幾秒後可以再試。 */
                        "Retry-After"?: number;
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @example rate_limited */
                            error: string;
                            retryAfter: number;
                        };
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/admin/audit": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * @description Audit events, newest first, 50 per page (51 returned when more exist). Filters combine. `action` matches the key or any key under it (`auth` matches `auth.passkey`); `actor=system` matches events without an actor; `from` is inclusive and `to` exclusive.
         *
         *     **呼叫方式**：瀏覽器　**限流**：不限
         */
        get: {
            parameters: {
                query?: {
                    before?: string;
                    actor?: string | "system";
                    action?: string;
                    targetType?: string;
                    targetId?: string;
                    subject?: string;
                    from?: string;
                    to?: string;
                };
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["AuditEvent"][];
                    };
                };
                /** @description OK */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/auth/sign-in/start": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * @description Starts a sign-in for any identity, after which the browser chooses `email` or `devices`. Nobody is asked and nothing is mailed yet, and the answer never says whether the account exists. With Turnstile on, send the token in `X-Keyway-Challenge` (403 `challenge_required` without one).
         *
         *     **呼叫方式**：瀏覽器　**限流**：每 10 分鐘 30 次（每個來源 IP）
         */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            /** @description OK */
            requestBody?: {
                content: {
                    "application/json": components["schemas"]["StartEmail"];
                };
            };
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["SignInStarted"];
                    };
                };
                /** @description OK */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description 被限流：等 `Retry-After` 秒後再試。 */
                429: {
                    headers: {
                        /** @description 幾秒後可以再試。 */
                        "Retry-After"?: number;
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @example rate_limited */
                            error: string;
                            retryAfter: number;
                        };
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/auth/sign-in/requests/{id}/devices": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * @description 用其他裝置核准: asks the account's recent signed-in devices to approve (once). When none can be asked, the email code is sent instead. The same answer for every identity: the number's new expiry.
         *
         *     **呼叫方式**：瀏覽器　**限流**：每 10 分鐘 30 次（每個來源 IP）
         */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    id: string;
                };
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["SignInDevicesAsked"];
                    };
                };
                /** @description OK */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description 被限流：等 `Retry-After` 秒後再試。 */
                429: {
                    headers: {
                        /** @description 幾秒後可以再試。 */
                        "Retry-After"?: number;
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @example rate_limited */
                            error: string;
                            retryAfter: number;
                        };
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/auth/sign-in/requests/{id}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * @description The request's state for the browser that started it, waiting up to `wait` seconds (default 25) for a change. `approved` signs this browser in (once).
         *
         *     **呼叫方式**：瀏覽器　**限流**：每 10 分鐘 600 次（每個來源 IP）
         */
        get: {
            parameters: {
                query?: {
                    wait?: number | null;
                };
                header?: never;
                path: {
                    id: string;
                };
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["SignInRequestState"];
                    };
                };
                /** @description OK */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description 被限流：等 `Retry-After` 秒後再試。 */
                429: {
                    headers: {
                        /** @description 幾秒後可以再試。 */
                        "Retry-After"?: number;
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @example rate_limited */
                            error: string;
                            retryAfter: number;
                        };
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/auth/sign-in/requests/{id}/email": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * @description 寄送驗證碼 (also 重新寄送, and 改用驗證碼 while devices are asked): mails the code and stops asking the devices. Works for 15 minutes after the start; the account's own cooldown and daily quota apply. The same answer for every identity.
         *
         *     **呼叫方式**：瀏覽器　**限流**：每 10 分鐘 30 次（每個來源 IP）
         */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    id: string;
                };
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["Ok"];
                    };
                };
                /** @description 被限流：等 `Retry-After` 秒後再試。 */
                429: {
                    headers: {
                        /** @description 幾秒後可以再試。 */
                        "Retry-After"?: number;
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @example rate_limited */
                            error: string;
                            retryAfter: number;
                        };
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/me/sign-in-requests": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * @description Open sign-in requests this device may approve. Read on open and poll while the dashboard is visible.
         *
         *     **呼叫方式**：瀏覽器　**限流**：不限
         */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            requests: components["schemas"]["SignInApprovalRequest"][];
                        };
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/me/sign-in-requests/{id}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** @description **呼叫方式**：瀏覽器　**限流**：不限 */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    id: string;
                };
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["SignInApprovalRequest"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/me/sign-in-requests/{id}/options": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * @description Passkey options for approving, once the right number was tapped. A wrong number ends the request (`mismatch`).
         *
         *     **呼叫方式**：瀏覽器　**限流**：每分鐘 10 次（每人）
         */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    id: string;
                };
                cookie?: never;
            };
            /** @description OK */
            requestBody?: {
                content: {
                    "application/json": components["schemas"]["SignInApprovalNumber"];
                };
            };
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["PasskeyOptions"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                409: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description 被限流：等 `Retry-After` 秒後再試。 */
                429: {
                    headers: {
                        /** @description 幾秒後可以再試。 */
                        "Retry-After"?: number;
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @example rate_limited */
                            error: string;
                            retryAfter: number;
                        };
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/me/sign-in-requests/{id}/approve": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** @description **呼叫方式**：瀏覽器　**限流**：不限 */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    id: string;
                };
                cookie?: never;
            };
            /** @description OK */
            requestBody?: {
                content: {
                    "application/json": components["schemas"]["SignInApprovalAssertion"];
                };
            };
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["Ok"];
                    };
                };
                /** @description OK */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                409: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/me/sign-in-requests/{id}/deny": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** @description **呼叫方式**：瀏覽器　**限流**：不限 */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    id: string;
                };
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["Ok"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/me/security/device-approval": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** @description **呼叫方式**：瀏覽器　**限流**：不限 */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["DeviceApprovalSetting"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        /**
         * @description 用其他裝置核准登入 on or off for the account. Needs a recent sign-in.
         *
         *     **呼叫方式**：瀏覽器　**限流**：不限
         */
        put: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            /** @description OK */
            requestBody?: {
                content: {
                    "application/json": {
                        enabled: boolean;
                    };
                };
            };
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["DeviceApprovalSetting"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/me/sessions/current/sign-in-requests": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        /**
         * @description 這台接收登入請求: whether sign-in requests may come to this device.
         *
         *     **呼叫方式**：瀏覽器　**限流**：不限
         */
        put: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            /** @description OK */
            requestBody?: {
                content: {
                    "application/json": components["schemas"]["SignInRequestsSwitch"];
                };
            };
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["DeviceApprovalSetting"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/me/sessions/{id}/sign-in-requests": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        /**
         * @description 接收登入請求 for one of my signed-in devices. Turning it on for another device needs a recent identity check (403 `recent_login_required`); turning it off applies at once. 404 for a session that is not mine, ended, or can never approve (recovery-only).
         *
         *     **呼叫方式**：瀏覽器　**限流**：不限
         */
        put: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    id: string;
                };
                cookie?: never;
            };
            /** @description OK */
            requestBody?: {
                content: {
                    "application/json": components["schemas"]["SignInRequestsSwitch"];
                };
            };
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["SignInRequestsSwitch"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/admin/sign-in-protection": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * @description Current and recent blocks (7 days), trusted networks and the limits.
         *
         *     **呼叫方式**：瀏覽器　**限流**：不限
         */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["SignInProtection"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/admin/sign-in-protection/blocks/{id}/clear": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * @description 解除: the address or account may try again at once. Audited.
         *
         *     **呼叫方式**：瀏覽器　**限流**：不限
         */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    id: string;
                };
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["Ok"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/admin/sign-in-protection/networks": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * @description Trusts a network: its addresses get no per-address sign-in limits or challenges, and their current blocks end. Audited.
         *
         *     **呼叫方式**：瀏覽器　**限流**：不限
         */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            /** @description OK */
            requestBody?: {
                content: {
                    "application/json": components["schemas"]["NewTrustedNetwork"];
                };
            };
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["TrustedNetwork"];
                    };
                };
                /** @description OK */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                409: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/admin/sign-in-protection/networks/{id}/delete": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * @description Stops trusting a network. Audited.
         *
         *     **呼叫方式**：瀏覽器　**限流**：不限
         */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    id: string;
                };
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["Ok"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/admin/status": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** @description **呼叫方式**：瀏覽器　**限流**：不限 */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ServiceStatus"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/admin/sync-jobs": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** @description **呼叫方式**：瀏覽器　**限流**：不限 */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["SyncJob"][];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/admin/sync": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** @description **呼叫方式**：瀏覽器　**限流**：不限 */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["SyncOverview"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/admin/sync/github/people": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** @description **呼叫方式**：瀏覽器　**限流**：不限 */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["GithubPeople"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/admin/sync/{provider}/refresh": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** @description **呼叫方式**：瀏覽器　**限流**：不限 */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    provider: "github";
                };
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description OK */
                202: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["SyncStarted"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                409: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                429: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/admin/apps": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** @description **呼叫方式**：瀏覽器、Keyway CLI、API 權杖（`apps:read`）　**限流**：不限 */
        get: {
            parameters: {
                query?: {
                    /** @description Only apps the signed-in person owns. Members always get only their own. */
                    owner?: "me";
                };
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["AdminApplication"][];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        put?: never;
        /** @description **呼叫方式**：瀏覽器、Keyway CLI、API 權杖（`apps:write`）　**限流**：不限 */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            /** @description OK */
            requestBody?: {
                content: {
                    "application/json": components["schemas"]["CreateApplication"];
                };
            };
            responses: {
                /** @description OK */
                201: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["Application"];
                    };
                };
                /** @description OK */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                409: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/admin/apps/{id}/owner-candidates": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * @description Who the app may be handed to (its owner or an administrator asks): active accounts that can use application management, matched by name or username, at most 20; and the roles that may own it, matched by name (administrators: the admin role, listed first, and every team role; others: the team roles they hold).
         *
         *     **呼叫方式**：瀏覽器、Keyway CLI、API 權杖（`apps:read`）　**限流**：不限
         */
        get: {
            parameters: {
                query?: {
                    query?: string;
                };
                header?: never;
                path: {
                    id: string;
                };
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["AppOwnerCandidates"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/admin/app-categories": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * @description The shared category list for bookmarks, SSO apps and routes. Members get the categories they see in the directory plus those of their own apps.
         *
         *     **呼叫方式**：瀏覽器、Keyway CLI、API 權杖（`apps:read`）　**限流**：不限
         */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApplicationCategories"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/admin/apps/{id}/enable": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** @description **呼叫方式**：瀏覽器、Keyway CLI、API 權杖（`apps:write`）　**限流**：不限 */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    id: string;
                };
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["Ok"];
                    };
                };
                /** @description OK */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                409: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/admin/apps/{id}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        /** @description **呼叫方式**：瀏覽器、Keyway CLI、API 權杖（`apps:write`）　**限流**：每小時 120 次（每人） */
        patch: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    id: string;
                };
                cookie?: never;
            };
            /** @description OK */
            requestBody?: {
                content: {
                    "application/json": components["schemas"]["UpdateApplication"];
                };
            };
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["AdminApplication"];
                    };
                };
                /** @description OK */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                409: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description 被限流：等 `Retry-After` 秒後再試。 */
                429: {
                    headers: {
                        /** @description 幾秒後可以再試。 */
                        "Retry-After"?: number;
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @example rate_limited */
                            error: string;
                            retryAfter: number;
                        };
                    };
                };
            };
        };
        trace?: never;
    };
    "/api/v1/admin/apps/{id}/position": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        /**
         * @description Places the app in its 應用目錄 section (its category, 成員的應用 or 未分類) and renumbers that section 10, 20, 30… in one transaction, so the order holds whatever the names. Whoever manages the app may place it; the other apps only change order.
         *
         *     **呼叫方式**：瀏覽器、Keyway CLI、API 權杖（`apps:write`）　**限流**：不限
         */
        put: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    id: string;
                };
                cookie?: never;
            };
            /** @description OK */
            requestBody?: {
                content: {
                    "application/json": components["schemas"]["AppPosition"];
                };
            };
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["Ok"];
                    };
                };
                /** @description OK */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/admin/apps/{id}/disable": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** @description **呼叫方式**：瀏覽器、Keyway CLI、API 權杖（`apps:write`）　**限流**：不限 */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    id: string;
                };
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["Ok"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                409: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/admin/apps/{id}/links": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** @description **呼叫方式**：瀏覽器、Keyway CLI、API 權杖（`apps:read`）　**限流**：不限 */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    id: string;
                };
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApplicationLink"][];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        put?: never;
        /** @description **呼叫方式**：瀏覽器、Keyway CLI、API 權杖（`apps:write`）　**限流**：不限 */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    id: string;
                };
                cookie?: never;
            };
            /** @description OK */
            requestBody?: {
                content: {
                    "application/json": components["schemas"]["ApplicationLinkInput"];
                };
            };
            responses: {
                /** @description OK */
                201: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApplicationLink"];
                    };
                };
                /** @description OK */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                409: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/admin/apps/{id}/links/{linkId}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        /** @description **呼叫方式**：瀏覽器、Keyway CLI、API 權杖（`apps:write`）　**限流**：不限 */
        patch: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    id: string;
                    linkId: string;
                };
                cookie?: never;
            };
            /** @description OK */
            requestBody?: {
                content: {
                    "application/json": components["schemas"]["UpdateApplicationLink"];
                };
            };
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApplicationLink"];
                    };
                };
                /** @description OK */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        trace?: never;
    };
    "/api/v1/admin/apps/{id}/links/{linkId}/delete": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** @description **呼叫方式**：瀏覽器、Keyway CLI、API 權杖（`apps:write`）　**限流**：不限 */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    id: string;
                    linkId: string;
                };
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["Ok"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/admin/apps/{id}/links/order": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        /** @description **呼叫方式**：瀏覽器、Keyway CLI、API 權杖（`apps:write`）　**限流**：不限 */
        put: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    id: string;
                };
                cookie?: never;
            };
            /** @description OK */
            requestBody?: {
                content: {
                    "application/json": components["schemas"]["ApplicationLinkOrder"];
                };
            };
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApplicationLink"][];
                    };
                };
                /** @description OK */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/admin/apps/{id}/sso": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** @description **呼叫方式**：瀏覽器　**限流**：不限 */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    id: string;
                };
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApplicationSso"];
                    };
                };
                /** @description OK */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                409: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                429: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                503: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        /** @description **呼叫方式**：瀏覽器　**限流**：每分鐘 10 次（每人） */
        put: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    id: string;
                };
                cookie?: never;
            };
            /** @description OK */
            requestBody?: {
                content: {
                    "application/json": components["schemas"]["ApplicationSsoWrite"];
                };
            };
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApplicationSso"];
                    };
                };
                /** @description OK */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                409: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description 被限流：等 `Retry-After` 秒後再試。 */
                429: {
                    headers: {
                        /** @description 幾秒後可以再試。 */
                        "Retry-After"?: number;
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @example rate_limited */
                            error: string;
                            retryAfter: number;
                        };
                    };
                };
                /** @description OK */
                503: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/admin/apps/{id}/sso/secret": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** @description **呼叫方式**：瀏覽器　**限流**：每分鐘 10 次（每人） */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    id: string;
                };
                cookie?: never;
            };
            /** @description OK */
            requestBody?: {
                content: {
                    "application/json": {
                        version: number;
                    };
                };
            };
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApplicationSsoSecret"];
                    };
                };
                /** @description OK */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                409: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description 被限流：等 `Retry-After` 秒後再試。 */
                429: {
                    headers: {
                        /** @description 幾秒後可以再試。 */
                        "Retry-After"?: number;
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @example rate_limited */
                            error: string;
                            retryAfter: number;
                        };
                    };
                };
                /** @description OK */
                503: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/admin/apps/{id}/sso/rotate": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** @description **呼叫方式**：瀏覽器　**限流**：每分鐘 10 次（每人） */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    id: string;
                };
                cookie?: never;
            };
            /** @description OK */
            requestBody?: {
                content: {
                    "application/json": {
                        version: number;
                    };
                };
            };
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApplicationSso"];
                    };
                };
                /** @description OK */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                409: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description 被限流：等 `Retry-After` 秒後再試。 */
                429: {
                    headers: {
                        /** @description 幾秒後可以再試。 */
                        "Retry-After"?: number;
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @example rate_limited */
                            error: string;
                            retryAfter: number;
                        };
                    };
                };
                /** @description OK */
                503: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/admin/apps/{id}/sso/revoke": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** @description **呼叫方式**：瀏覽器　**限流**：每分鐘 10 次（每人） */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    id: string;
                };
                cookie?: never;
            };
            /** @description OK */
            requestBody?: {
                content: {
                    "application/json": {
                        version: number;
                    };
                };
            };
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApplicationSso"];
                    };
                };
                /** @description OK */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                409: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description 被限流：等 `Retry-After` 秒後再試。 */
                429: {
                    headers: {
                        /** @description 幾秒後可以再試。 */
                        "Retry-After"?: number;
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @example rate_limited */
                            error: string;
                            retryAfter: number;
                        };
                    };
                };
                /** @description OK */
                503: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/admin/nas": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** @description **呼叫方式**：瀏覽器　**限流**：不限 */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["NasOverview"];
                    };
                };
                /** @description OK */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                409: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                429: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                503: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/me/nas": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** @description **呼叫方式**：瀏覽器　**限流**：每分鐘 12 次（每人） */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["NasStatus"];
                    };
                };
                /** @description OK */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                409: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description 被限流：等 `Retry-After` 秒後再試。 */
                429: {
                    headers: {
                        /** @description 幾秒後可以再試。 */
                        "Retry-After"?: number;
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @example rate_limited */
                            error: string;
                            retryAfter: number;
                        };
                    };
                };
                /** @description OK */
                503: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/me/nas/password-strength": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** @description **呼叫方式**：瀏覽器　**限流**：每分鐘 20 次（每人） */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            /** @description OK */
            requestBody?: {
                content: {
                    "application/json": {
                        password: string;
                    };
                };
            };
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["NasPasswordStrength"];
                    };
                };
                /** @description OK */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                409: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description 被限流：等 `Retry-After` 秒後再試。 */
                429: {
                    headers: {
                        /** @description 幾秒後可以再試。 */
                        "Retry-After"?: number;
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @example rate_limited */
                            error: string;
                            retryAfter: number;
                        };
                    };
                };
                /** @description OK */
                503: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/me/nas/password": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        /** @description **呼叫方式**：瀏覽器　**限流**：每分鐘 12 次（每人） */
        put: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            /** @description OK */
            requestBody?: {
                content: {
                    "application/json": components["schemas"]["NasPasswordChange"];
                };
            };
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["NasAccount"];
                    };
                };
                /** @description OK */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                409: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description 被限流：等 `Retry-After` 秒後再試。 */
                429: {
                    headers: {
                        /** @description 幾秒後可以再試。 */
                        "Retry-After"?: number;
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @example rate_limited */
                            error: string;
                            retryAfter: number;
                        };
                    };
                };
                /** @description OK */
                503: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/admin/nas/connection": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** @description **呼叫方式**：瀏覽器　**限流**：不限 */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["NasConnection"];
                    };
                };
                /** @description OK */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["NasConnectionError"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["NasConnectionError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["NasConnectionError"];
                    };
                };
                /** @description OK */
                409: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["NasConnectionError"];
                    };
                };
                /** @description OK */
                429: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["NasConnectionError"];
                    };
                };
                /** @description OK */
                503: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["NasConnectionError"];
                    };
                };
            };
        };
        /** @description **呼叫方式**：瀏覽器　**限流**：每小時 20 次（每人） */
        put: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            /** @description OK */
            requestBody?: {
                content: {
                    "application/json": components["schemas"]["NasConnectionSave"];
                };
            };
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["NasConnection"];
                    };
                };
                /** @description OK */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["NasConnectionError"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["NasConnectionError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["NasConnectionError"];
                    };
                };
                /** @description OK */
                409: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["NasConnectionError"];
                    };
                };
                /** @description 被限流：等 `Retry-After` 秒後再試。 */
                429: {
                    headers: {
                        /** @description 幾秒後可以再試。 */
                        "Retry-After"?: number;
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @example rate_limited */
                            error: string;
                            retryAfter: number;
                        };
                    };
                };
                /** @description OK */
                503: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["NasConnectionError"];
                    };
                };
            };
        };
        post?: never;
        /** @description **呼叫方式**：瀏覽器　**限流**：每小時 20 次（每人） */
        delete: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["Ok"];
                    };
                };
                /** @description OK */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["NasConnectionError"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["NasConnectionError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["NasConnectionError"];
                    };
                };
                /** @description OK */
                409: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["NasConnectionError"];
                    };
                };
                /** @description 被限流：等 `Retry-After` 秒後再試。 */
                429: {
                    headers: {
                        /** @description 幾秒後可以再試。 */
                        "Retry-After"?: number;
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @example rate_limited */
                            error: string;
                            retryAfter: number;
                        };
                    };
                };
                /** @description OK */
                503: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["NasConnectionError"];
                    };
                };
            };
        };
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/admin/nas/connection/probe-certificate": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** @description **呼叫方式**：瀏覽器　**限流**：每 10 分鐘 10 次（每人） */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            /** @description OK */
            requestBody?: {
                content: {
                    "application/json": components["schemas"]["NasProbeInput"];
                };
            };
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["NasCertificate"];
                    };
                };
                /** @description OK */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["NasConnectionError"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["NasConnectionError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["NasConnectionError"];
                    };
                };
                /** @description OK */
                409: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["NasConnectionError"];
                    };
                };
                /** @description 被限流：等 `Retry-After` 秒後再試。 */
                429: {
                    headers: {
                        /** @description 幾秒後可以再試。 */
                        "Retry-After"?: number;
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @example rate_limited */
                            error: string;
                            retryAfter: number;
                        };
                    };
                };
                /** @description OK */
                503: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["NasConnectionError"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/admin/nas/connection/test": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** @description **呼叫方式**：瀏覽器　**限流**：每 10 分鐘 10 次（每人） */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["Ok"];
                    };
                };
                /** @description OK */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["NasConnectionError"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["NasConnectionError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["NasConnectionError"];
                    };
                };
                /** @description OK */
                409: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["NasConnectionError"];
                    };
                };
                /** @description 被限流：等 `Retry-After` 秒後再試。 */
                429: {
                    headers: {
                        /** @description 幾秒後可以再試。 */
                        "Retry-After"?: number;
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @example rate_limited */
                            error: string;
                            retryAfter: number;
                        };
                    };
                };
                /** @description OK */
                503: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["NasConnectionError"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/admin/nas/connection/sync": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        /** @description **呼叫方式**：瀏覽器　**限流**：每小時 20 次（每人） */
        put: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            /** @description OK */
            requestBody?: {
                content: {
                    "application/json": components["schemas"]["NasSyncInput"];
                };
            };
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["NasConnection"];
                    };
                };
                /** @description OK */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["NasConnectionError"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["NasConnectionError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["NasConnectionError"];
                    };
                };
                /** @description OK */
                409: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["NasConnectionError"];
                    };
                };
                /** @description 被限流：等 `Retry-After` 秒後再試。 */
                429: {
                    headers: {
                        /** @description 幾秒後可以再試。 */
                        "Retry-After"?: number;
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @example rate_limited */
                            error: string;
                            retryAfter: number;
                        };
                    };
                };
                /** @description OK */
                503: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["NasConnectionError"];
                    };
                };
            };
        };
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/me/nas/password/vault/options": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** @description **呼叫方式**：瀏覽器　**限流**：每分鐘 12 次（每人） */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["NasVaultOptions"];
                    };
                };
                /** @description OK */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                409: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description 被限流：等 `Retry-After` 秒後再試。 */
                429: {
                    headers: {
                        /** @description 幾秒後可以再試。 */
                        "Retry-After"?: number;
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @example rate_limited */
                            error: string;
                            retryAfter: number;
                        };
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/me/nas/password/vault": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        /** @description **呼叫方式**：瀏覽器　**限流**：每分鐘 12 次（每人） */
        put: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            /** @description OK */
            requestBody?: {
                content: {
                    "application/json": {
                        /** Format: uuid */
                        challengeId: string;
                        credential: {
                            id: string;
                            rawId: string;
                            /** @enum {string} */
                            type: "public-key";
                            response: {
                                clientDataJSON: string;
                                attestationObject?: string;
                                authenticatorData?: string;
                                signature?: string;
                                transports?: string[];
                            } & {
                                [key: string]: unknown;
                            };
                            clientExtensionResults: {
                                [key: string]: unknown;
                            };
                        } & {
                            [key: string]: unknown;
                        };
                        version: number;
                        sealed: components["schemas"]["NasPasswordSealed"];
                    };
                };
            };
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["Ok"];
                    };
                };
                /** @description OK */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                409: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description 被限流：等 `Retry-After` 秒後再試。 */
                429: {
                    headers: {
                        /** @description 幾秒後可以再試。 */
                        "Retry-After"?: number;
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @example rate_limited */
                            error: string;
                            retryAfter: number;
                        };
                    };
                };
            };
        };
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/me/nas/password/reveal/options": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** @description **呼叫方式**：瀏覽器　**限流**：每分鐘 12 次（每人） */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["NasVaultOptions"];
                    };
                };
                /** @description OK */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                409: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description 被限流：等 `Retry-After` 秒後再試。 */
                429: {
                    headers: {
                        /** @description 幾秒後可以再試。 */
                        "Retry-After"?: number;
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @example rate_limited */
                            error: string;
                            retryAfter: number;
                        };
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/me/nas/password/reveal": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** @description **呼叫方式**：瀏覽器　**限流**：每分鐘 12 次（每人） */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            /** @description OK */
            requestBody?: {
                content: {
                    "application/json": {
                        /** Format: uuid */
                        challengeId: string;
                        credential: {
                            id: string;
                            rawId: string;
                            /** @enum {string} */
                            type: "public-key";
                            response: {
                                clientDataJSON: string;
                                attestationObject?: string;
                                authenticatorData?: string;
                                signature?: string;
                                transports?: string[];
                            } & {
                                [key: string]: unknown;
                            };
                            clientExtensionResults: {
                                [key: string]: unknown;
                            };
                        } & {
                            [key: string]: unknown;
                        };
                    };
                };
            };
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["NasPasswordSealed"];
                    };
                };
                /** @description OK */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                409: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description 被限流：等 `Retry-After` 秒後再試。 */
                429: {
                    headers: {
                        /** @description 幾秒後可以再試。 */
                        "Retry-After"?: number;
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @example rate_limited */
                            error: string;
                            retryAfter: number;
                        };
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/me/access-tokens": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** @description **呼叫方式**：瀏覽器　**限流**：不限 */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["AccessTokenList"];
                    };
                };
                /** @description OK */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        put?: never;
        /** @description **呼叫方式**：瀏覽器　**限流**：不限 */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            /** @description OK */
            requestBody?: {
                content: {
                    "application/json": components["schemas"]["NewAccessToken"];
                };
            };
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["CreatedAccessToken"];
                    };
                };
                /** @description OK */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                429: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/me/access-tokens/{id}/revoke-previous": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** @description **呼叫方式**：瀏覽器　**限流**：每小時 30 次（每人） */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    id: string;
                };
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["Ok"];
                    };
                };
                /** @description OK */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                409: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description 被限流：等 `Retry-After` 秒後再試。 */
                429: {
                    headers: {
                        /** @description 幾秒後可以再試。 */
                        "Retry-After"?: number;
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @example rate_limited */
                            error: string;
                            retryAfter: number;
                        };
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/me/access-tokens/{id}/revoke": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** @description **呼叫方式**：瀏覽器　**限流**：不限 */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    id: string;
                };
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["Ok"];
                    };
                };
                /** @description OK */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/admin/access-tokens": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** @description **呼叫方式**：瀏覽器　**限流**：不限 */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["AccessTokenList"];
                    };
                };
                /** @description OK */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        put?: never;
        /** @description **呼叫方式**：瀏覽器　**限流**：不限 */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            /** @description OK */
            requestBody?: {
                content: {
                    "application/json": components["schemas"]["NewServiceToken"];
                };
            };
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["CreatedAccessToken"];
                    };
                };
                /** @description OK */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                429: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/admin/access-tokens/{id}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        /** @description **呼叫方式**：瀏覽器　**限流**：不限 */
        patch: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    id: string;
                };
                cookie?: never;
            };
            /** @description OK */
            requestBody?: {
                content: {
                    "application/json": components["schemas"]["AccessTokenLimit"];
                };
            };
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["AccessToken"];
                    };
                };
                /** @description OK */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        trace?: never;
    };
    "/api/v1/me/access-tokens/{id}/rotate": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * @description A new secret, shown once. The old one keeps working for `overlapHours` so apps can switch over; needs a recent sign-in.
         *
         *     **呼叫方式**：瀏覽器　**限流**：每小時 30 次（每人）
         */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    id: string;
                };
                cookie?: never;
            };
            /** @description OK */
            requestBody?: {
                content: {
                    "application/json": components["schemas"]["RotateAccessToken"];
                };
            };
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["CreatedAccessToken"];
                    };
                };
                /** @description OK */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description 被限流：等 `Retry-After` 秒後再試。 */
                429: {
                    headers: {
                        /** @description 幾秒後可以再試。 */
                        "Retry-After"?: number;
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @example rate_limited */
                            error: string;
                            retryAfter: number;
                        };
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/admin/access-tokens/{id}/rotate": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * @description A new secret, shown once. The old one keeps working for `overlapHours` so apps can switch over; needs a recent sign-in.
         *
         *     **呼叫方式**：瀏覽器　**限流**：每小時 30 次（每人）
         */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    id: string;
                };
                cookie?: never;
            };
            /** @description OK */
            requestBody?: {
                content: {
                    "application/json": components["schemas"]["RotateAccessToken"];
                };
            };
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["CreatedAccessToken"];
                    };
                };
                /** @description OK */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description 被限流：等 `Retry-After` 秒後再試。 */
                429: {
                    headers: {
                        /** @description 幾秒後可以再試。 */
                        "Retry-After"?: number;
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @example rate_limited */
                            error: string;
                            retryAfter: number;
                        };
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/admin/access-tokens/{id}/revoke-previous": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** @description **呼叫方式**：瀏覽器　**限流**：每小時 30 次（每人） */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    id: string;
                };
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["Ok"];
                    };
                };
                /** @description OK */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                409: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description 被限流：等 `Retry-After` 秒後再試。 */
                429: {
                    headers: {
                        /** @description 幾秒後可以再試。 */
                        "Retry-After"?: number;
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @example rate_limited */
                            error: string;
                            retryAfter: number;
                        };
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/admin/access-tokens/{id}/revoke": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** @description **呼叫方式**：瀏覽器　**限流**：不限 */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    id: string;
                };
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["Ok"];
                    };
                };
                /** @description OK */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/me/api-tokens": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * @description My API tokens (active and ended), newest first.
         *
         *     **呼叫方式**：瀏覽器　**限流**：不限
         */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiTokenList"];
                    };
                };
                /** @description OK */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                429: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        put?: never;
        /**
         * @description Creates an API token; the secret is in the answer only. Needs a recent identity check. 409 `too_many_tokens` at the active-token cap.
         *
         *     **呼叫方式**：瀏覽器　**限流**：不限
         */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            /** @description OK */
            requestBody?: {
                content: {
                    "application/json": components["schemas"]["NewApiToken"];
                };
            };
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["CreatedApiToken"];
                    };
                };
                /** @description OK */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                409: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                429: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/me/api-tokens/{id}/rotate": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * @description A new secret, shown once. The old one keeps working for `overlapHours` (0–24); needs a recent identity check.
         *
         *     **呼叫方式**：瀏覽器　**限流**：每小時 30 次（每人）
         */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    id: string;
                };
                cookie?: never;
            };
            /** @description OK */
            requestBody?: {
                content: {
                    "application/json": components["schemas"]["RotateApiToken"];
                };
            };
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["CreatedApiToken"];
                    };
                };
                /** @description OK */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description 被限流：等 `Retry-After` 秒後再試。 */
                429: {
                    headers: {
                        /** @description 幾秒後可以再試。 */
                        "Retry-After"?: number;
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @example rate_limited */
                            error: string;
                            retryAfter: number;
                        };
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/me/api-tokens/{id}/revoke-previous": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** @description **呼叫方式**：瀏覽器　**限流**：每小時 30 次（每人） */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    id: string;
                };
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["Ok"];
                    };
                };
                /** @description OK */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                409: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description 被限流：等 `Retry-After` 秒後再試。 */
                429: {
                    headers: {
                        /** @description 幾秒後可以再試。 */
                        "Retry-After"?: number;
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @example rate_limited */
                            error: string;
                            retryAfter: number;
                        };
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/me/api-tokens/{id}/revoke": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** @description **呼叫方式**：瀏覽器　**限流**：不限 */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    id: string;
                };
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["Ok"];
                    };
                };
                /** @description OK */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                429: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/admin/api-tokens": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * @description Everyone's active API tokens and those ended in the last 30 days.
         *
         *     **呼叫方式**：瀏覽器　**限流**：不限
         */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiTokenList"];
                    };
                };
                /** @description OK */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                429: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/admin/api-tokens/{id}/revoke": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** @description **呼叫方式**：瀏覽器　**限流**：不限 */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    id: string;
                };
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["Ok"];
                    };
                };
                /** @description OK */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                429: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/apps/me": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * @description The app this service token belongs to, who may sign in to it, and the token.
         *
         *     **呼叫方式**：服務權杖　**限流**：不限
         */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["AppDirectoryApp"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            error: "invalid_token";
                        };
                    };
                };
                /** @description OK */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                429: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/apps/me/users/{sub}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * @description One person by `sub` (the identity header's). 404 when they cannot open the app and it has not seen them in the last 90 days, exactly as for an unknown `sub`.
         *
         *     **呼叫方式**：服務權杖　**限流**：不限
         */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    sub: string;
                };
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["AppUser"];
                    };
                };
                /** @description Unchanged */
                304: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content?: never;
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            error: "invalid_token";
                        };
                    };
                };
                /** @description OK */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                429: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/apps/me/users/lookup": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * @description Up to 100 `sub`s and 100 emails in one request (counts as one). Emails match only people in scope.
         *
         *     **呼叫方式**：服務權杖　**限流**：不限
         */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            /** @description OK */
            requestBody?: {
                content: {
                    "application/json": components["schemas"]["AppDirectoryLookup"];
                };
            };
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["AppDirectoryLookupResult"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            error: "invalid_token";
                        };
                    };
                };
                /** @description OK */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                429: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/apps/me/users": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * @description Everyone who can open the app now, by `sub`, up to 200 at a time. `updatedSince` lists only people whose details changed since then.
         *
         *     **呼叫方式**：服務權杖　**限流**：不限
         */
        get: {
            parameters: {
                query?: {
                    cursor?: string;
                    updatedSince?: string;
                    limit?: number;
                };
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["AppDirectoryUsers"];
                    };
                };
                /** @description Unchanged */
                304: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content?: never;
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            error: "invalid_token";
                        };
                    };
                };
                /** @description OK */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                429: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/apps/{id}/icon": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * @description The app's icon, to whoever sees the app in 我的應用 or manages it. Never cached by shared caches.
         *
         *     **呼叫方式**：不需登入　**限流**：不限
         */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    id: string;
                };
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Private processed icon (128 × 128 WebP) */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "image/webp": string;
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                503: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/apps/{id}/links/{linkId}/icon": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * @description An extra link's icon, to whoever sees that link in 我的應用 (a link limited to some roles only to them) or manages the app.
         *
         *     **呼叫方式**：不需登入　**限流**：不限
         */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    id: string;
                    linkId: string;
                };
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Private processed icon (128 × 128 WebP) */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "image/webp": string;
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                503: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/admin/apps/{id}/icon": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * @description Upload the app's icon: PNG, JPEG or WebP up to 2 MiB, stored as a 128 × 128 WebP. An opaque, roughly square image fills the tile; others keep a margin.
         *
         *     **呼叫方式**：瀏覽器、Keyway CLI、API 權杖（`apps:write`）　**限流**：每分鐘 5 次（每人）；每分鐘 20 次（全站）
         */
        post: {
            parameters: {
                query?: never;
                header: {
                    /** @description The current icon id, or `none` when there is no icon yet (compare-and-swap). */
                    "if-match": string | "none";
                };
                path: {
                    id: string;
                };
                cookie?: never;
            };
            requestBody: {
                content: {
                    "application/octet-stream": string;
                    "image/png": string;
                    "image/jpeg": string;
                    "image/webp": string;
                };
            };
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApplicationIconSaved"];
                    };
                };
                /** @description OK */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                409: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                413: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                415: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description 被限流：等 `Retry-After` 秒後再試。 */
                429: {
                    headers: {
                        /** @description 幾秒後可以再試。 */
                        "Retry-After"?: number;
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @example rate_limited */
                            error: string;
                            retryAfter: number;
                        };
                    };
                };
                /** @description OK */
                503: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/admin/apps/{id}/icon/preset": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * @description Set the app's icon from 圖示庫: a Lucide glyph centred on a full tile of the chosen colour. Unknown icon names give `unknown_icon`. Shares the upload budget.
         *
         *     **呼叫方式**：瀏覽器、Keyway CLI、API 權杖（`apps:write`）　**限流**：每分鐘 5 次（每人）；每分鐘 20 次（全站）
         */
        post: {
            parameters: {
                query?: never;
                header: {
                    /** @description The current icon id, or `none` when there is no icon yet (compare-and-swap). */
                    "if-match": string | "none";
                };
                path: {
                    id: string;
                };
                cookie?: never;
            };
            /** @description OK */
            requestBody?: {
                content: {
                    "application/json": components["schemas"]["ApplicationIconPreset"];
                };
            };
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApplicationIconSaved"];
                    };
                };
                /** @description OK */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                409: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                413: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                415: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description 被限流：等 `Retry-After` 秒後再試。 */
                429: {
                    headers: {
                        /** @description 幾秒後可以再試。 */
                        "Retry-After"?: number;
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @example rate_limited */
                            error: string;
                            retryAfter: number;
                        };
                    };
                };
                /** @description OK */
                503: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/admin/apps/{id}/icon/remove": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * @description Remove the app's icon; 我的應用 shows its monogram again.
         *
         *     **呼叫方式**：瀏覽器、Keyway CLI、API 權杖（`apps:write`）　**限流**：不限
         */
        post: {
            parameters: {
                query?: never;
                header: {
                    /** @description The current icon id, or `none` when there is no icon yet (compare-and-swap). */
                    "if-match": string | "none";
                };
                path: {
                    id: string;
                };
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["Ok"];
                    };
                };
                /** @description OK */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                409: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/admin/apps/{id}/links/{linkId}/icon": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * @description Upload an extra link's icon, with the same formats and limits as an app icon. It shows before the link's label in 我的應用.
         *
         *     **呼叫方式**：瀏覽器、Keyway CLI、API 權杖（`apps:write`）　**限流**：每分鐘 5 次（每人）；每分鐘 20 次（全站）
         */
        post: {
            parameters: {
                query?: never;
                header: {
                    /** @description The current icon id, or `none` when there is no icon yet (compare-and-swap). */
                    "if-match": string | "none";
                };
                path: {
                    id: string;
                    linkId: string;
                };
                cookie?: never;
            };
            requestBody: {
                content: {
                    "application/octet-stream": string;
                    "image/png": string;
                    "image/jpeg": string;
                    "image/webp": string;
                };
            };
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApplicationIconSaved"];
                    };
                };
                /** @description OK */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                409: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                413: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                415: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description 被限流：等 `Retry-After` 秒後再試。 */
                429: {
                    headers: {
                        /** @description 幾秒後可以再試。 */
                        "Retry-After"?: number;
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @example rate_limited */
                            error: string;
                            retryAfter: number;
                        };
                    };
                };
                /** @description OK */
                503: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/admin/apps/{id}/links/{linkId}/icon/preset": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * @description Set an extra link's icon from 圖示庫. Unlike an app icon the background may be null: the glyph is then drawn on the link's chip in the chip's text colour or `glyphColor` (the stored image is the glyph on transparency, for clients that only show images).
         *
         *     **呼叫方式**：瀏覽器、Keyway CLI、API 權杖（`apps:write`）　**限流**：每分鐘 5 次（每人）；每分鐘 20 次（全站）
         */
        post: {
            parameters: {
                query?: never;
                header: {
                    /** @description The current icon id, or `none` when there is no icon yet (compare-and-swap). */
                    "if-match": string | "none";
                };
                path: {
                    id: string;
                    linkId: string;
                };
                cookie?: never;
            };
            /** @description OK */
            requestBody?: {
                content: {
                    "application/json": components["schemas"]["LinkIconPreset"];
                };
            };
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApplicationIconSaved"];
                    };
                };
                /** @description OK */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                409: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                413: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                415: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description 被限流：等 `Retry-After` 秒後再試。 */
                429: {
                    headers: {
                        /** @description 幾秒後可以再試。 */
                        "Retry-After"?: number;
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @example rate_limited */
                            error: string;
                            retryAfter: number;
                        };
                    };
                };
                /** @description OK */
                503: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/admin/apps/{id}/links/{linkId}/icon/remove": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * @description Remove an extra link's icon.
         *
         *     **呼叫方式**：瀏覽器、Keyway CLI、API 權杖（`apps:write`）　**限流**：不限
         */
        post: {
            parameters: {
                query?: never;
                header: {
                    /** @description The current icon id, or `none` when there is no icon yet (compare-and-swap). */
                    "if-match": string | "none";
                };
                path: {
                    id: string;
                    linkId: string;
                };
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["Ok"];
                    };
                };
                /** @description OK */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                409: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/auth/destination": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** @description **呼叫方式**：不需登入　**限流**：每分鐘 60 次（每個來源 IP） */
        get: {
            parameters: {
                query: {
                    returnTo: string;
                };
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["SignInDestination"];
                    };
                };
                /** @description 被限流：等 `Retry-After` 秒後再試。 */
                429: {
                    headers: {
                        /** @description 幾秒後可以再試。 */
                        "Retry-After"?: number;
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @example rate_limited */
                            error: string;
                            retryAfter: number;
                        };
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/auth/destination/icon": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** @description **呼叫方式**：不需登入　**限流**：每分鐘 60 次（每個來源 IP） */
        get: {
            parameters: {
                query: {
                    returnTo: string;
                };
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description The destination app's processed icon */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "image/webp": string;
                    };
                };
                /** @description OK */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description 被限流：等 `Retry-After` 秒後再試。 */
                429: {
                    headers: {
                        /** @description 幾秒後可以再試。 */
                        "Retry-After"?: number;
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @example rate_limited */
                            error: string;
                            retryAfter: number;
                        };
                    };
                };
                /** @description OK */
                503: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/me/notification-log": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * @description 通知紀錄: the caller's own notifications of the last 30 days, newest first, 50 per page, with each channel's result (inbox, push).
         *
         *     **呼叫方式**：瀏覽器、Keyway CLI、API 權杖（`notifications:read`）　**限流**：不限
         */
        get: {
            parameters: {
                query?: {
                    topic?: string;
                    channel?: "inbox" | "push";
                    before?: string;
                };
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["NotificationLog"];
                    };
                };
                /** @description OK */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/admin/notification-log": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * @description 管理主控台 › 通知紀錄: everyone's notifications of the last 30 days, newest first, 50 per page, with each channel's result; filters by recipient, topic and channel combine. Administrators only.
         *
         *     **呼叫方式**：瀏覽器　**限流**：不限
         */
        get: {
            parameters: {
                query?: {
                    topic?: string;
                    channel?: "inbox" | "push";
                    before?: string;
                    recipient?: string;
                };
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["NotificationLog"];
                    };
                };
                /** @description OK */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/notifications": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** @description **呼叫方式**：瀏覽器、Keyway CLI、API 權杖（`notifications:read`）　**限流**：不限 */
        get: {
            parameters: {
                query?: {
                    category?: "account" | "security" | "membership" | "announcements" | "system";
                    before?: string;
                    archived?: "true";
                    unread?: "true";
                };
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["NotificationInbox"];
                    };
                };
                /** @description OK */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/notifications/unread-count": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** @description **呼叫方式**：瀏覽器、Keyway CLI、API 權杖（`notifications:read`）　**限流**：不限 */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["NotificationUnread"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/notifications/read": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** @description **呼叫方式**：瀏覽器、Keyway CLI、API 權杖（`notifications:write`）　**限流**：不限 */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            /** @description OK */
            requestBody?: {
                content: {
                    "application/json": {
                        ids: string[];
                    };
                };
            };
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["Ok"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/notifications/read-all": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** @description **呼叫方式**：瀏覽器、Keyway CLI、API 權杖（`notifications:write`）　**限流**：不限 */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            /** @description OK */
            requestBody?: {
                content: {
                    "application/json": {
                        /** @enum {string} */
                        category?: "account" | "security" | "membership" | "announcements" | "system";
                    };
                };
            };
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["Ok"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/notifications/read-count": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** @description **呼叫方式**：瀏覽器、Keyway CLI、API 權杖（`notifications:read`）　**限流**：不限 */
        get: {
            parameters: {
                query?: {
                    category?: "account" | "security" | "membership" | "announcements" | "system";
                };
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["NotificationReadCount"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/notifications/restore": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * @description Restores the caller's own notifications by ID; IDs of other people's notifications are ignored.
         *
         *     **呼叫方式**：瀏覽器、Keyway CLI、API 權杖（`notifications:write`）　**限流**：每分鐘 60 次（每人）
         */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            /** @description OK */
            requestBody?: {
                content: {
                    "application/json": {
                        ids: string[];
                    };
                };
            };
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["NotificationsRestored"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description 被限流：等 `Retry-After` 秒後再試。 */
                429: {
                    headers: {
                        /** @description 幾秒後可以再試。 */
                        "Retry-After"?: number;
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @example rate_limited */
                            error: string;
                            retryAfter: number;
                        };
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/notifications/archive": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * @description Archives the caller's own notifications by ID; IDs of other people's notifications are ignored.
         *
         *     **呼叫方式**：瀏覽器、Keyway CLI、API 權杖（`notifications:write`）　**限流**：每分鐘 60 次（每人）
         */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            /** @description OK */
            requestBody?: {
                content: {
                    "application/json": {
                        ids: string[];
                    };
                };
            };
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["NotificationsArchived"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description 被限流：等 `Retry-After` 秒後再試。 */
                429: {
                    headers: {
                        /** @description 幾秒後可以再試。 */
                        "Retry-After"?: number;
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @example rate_limited */
                            error: string;
                            retryAfter: number;
                        };
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/notifications/archive-read": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * @description Archives every read notification the caller sees in the inbox.
         *
         *     **呼叫方式**：瀏覽器、Keyway CLI、API 權杖（`notifications:write`）　**限流**：每分鐘 60 次（每人）
         */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            /** @description OK */
            requestBody?: {
                content: {
                    "application/json": {
                        /** @enum {string} */
                        category?: "account" | "security" | "membership" | "announcements" | "system";
                    };
                };
            };
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["NotificationsArchived"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description 被限流：等 `Retry-After` 秒後再試。 */
                429: {
                    headers: {
                        /** @description 幾秒後可以再試。 */
                        "Retry-After"?: number;
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @example rate_limited */
                            error: string;
                            retryAfter: number;
                        };
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/me/notification-preferences": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** @description **呼叫方式**：瀏覽器　**限流**：不限 */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["NotificationSettings"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        /** @description **呼叫方式**：瀏覽器　**限流**：不限 */
        put: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            /** @description OK */
            requestBody?: {
                content: {
                    "application/json": components["schemas"]["SaveNotificationSettings"];
                };
            };
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["NotificationSettings"];
                    };
                };
                /** @description OK */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/me/push-subscriptions": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** @description **呼叫方式**：瀏覽器　**限流**：不限 */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            /** @description OK */
            requestBody?: {
                content: {
                    "application/json": components["schemas"]["PushSubscribe"];
                };
            };
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["PushSubscribed"];
                    };
                };
                /** @description OK */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                409: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                503: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/me/push-subscriptions/{id}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        post?: never;
        /** @description **呼叫方式**：瀏覽器　**限流**：不限 */
        delete: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    id: string;
                };
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["Ok"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        options?: never;
        head?: never;
        /** @description **呼叫方式**：瀏覽器　**限流**：不限 */
        patch: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    id: string;
                };
                cookie?: never;
            };
            /** @description OK */
            requestBody?: {
                content: {
                    "application/json": {
                        label: string;
                    };
                };
            };
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["Ok"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        trace?: never;
    };
    "/api/v1/me/push-subscriptions/{id}/test": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** @description **呼叫方式**：瀏覽器　**限流**：每 30 秒 1 次（每人） */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    id: string;
                };
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["Ok"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description 被限流：等 `Retry-After` 秒後再試。 */
                429: {
                    headers: {
                        /** @description 幾秒後可以再試。 */
                        "Retry-After"?: number;
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @example rate_limited */
                            error: string;
                            retryAfter: number;
                        };
                    };
                };
                /** @description OK */
                503: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/notifications/act": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * @description A push notification's action button. Authorized only by the one-time token; cookies are ignored.
         *
         *     **呼叫方式**：通知中的一次性連結　**限流**：每 10 分鐘 30 次（每個來源 IP）；每 10 分鐘 600 次（全站）
         */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            /** @description OK */
            requestBody?: {
                content: {
                    "application/json": components["schemas"]["NotificationAct"];
                };
            };
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["NotificationActResult"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["NotificationActResult"];
                    };
                };
                /** @description OK */
                409: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["NotificationActResult"];
                    };
                };
                /** @description OK */
                410: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["NotificationActResult"];
                    };
                };
                /** @description 被限流：等 `Retry-After` 秒後再試。 */
                429: {
                    headers: {
                        /** @description 幾秒後可以再試。 */
                        "Retry-After"?: number;
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @example rate_limited */
                            error: string;
                            retryAfter: number;
                        };
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/announcements": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * @description Announcements one may read, pinned first and then newest first (at most 200). `status=expired` lists the expired ones.
         *
         *     **呼叫方式**：瀏覽器、Keyway CLI、API 權杖（`announcements:read`）　**限流**：不限
         */
        get: {
            parameters: {
                query?: {
                    status?: "current" | "expired";
                };
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["AnnouncementList"];
                    };
                };
                /** @description OK */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        put?: never;
        /**
         * @description Posts to the inbox, optionally pushes and queues individual email when `forceEmail` is selected and mail is configured. Members post 5 a day each and 60 a day together. Administrators post 10 an hour and 30 a day each. Only administrators can pin or address everyone. A 429 carries Retry-After.
         *
         *     **呼叫方式**：瀏覽器、Keyway CLI、API 權杖（`announcements:write`）　**限流**：每天 5 次（每人）；每小時 10 次（每人）；每天 30 次（每人）；每天 60 次（全站）
         */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            /** @description OK */
            requestBody?: {
                content: {
                    "application/json": components["schemas"]["CreateAnnouncement"];
                };
            };
            responses: {
                /** @description OK */
                201: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["AnnouncementCreated"];
                    };
                };
                /** @description OK */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description 被限流：等 `Retry-After` 秒後再試。 */
                429: {
                    headers: {
                        /** @description 幾秒後可以再試。 */
                        "Retry-After"?: number;
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @example rate_limited */
                            error: string;
                            retryAfter: number;
                        };
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/announcements/unread-count": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** @description **呼叫方式**：瀏覽器、Keyway CLI、API 權杖（`announcements:read`）　**限流**：不限 */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["AnnouncementUnread"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/announcements/options": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * @description Roles and people one may address, and what this poster may choose.
         *
         *     **呼叫方式**：瀏覽器、Keyway CLI、API 權杖（`announcements:read`）　**限流**：不限
         */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["AnnouncementOptions"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/announcements/reach": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * @description How many people an audience reaches, and how many of them turned push off.
         *
         *     **呼叫方式**：瀏覽器、Keyway CLI、API 權杖（`announcements:read`）　**限流**：不限
         */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            /** @description OK */
            requestBody?: {
                content: {
                    "application/json": {
                        audience: components["schemas"]["AnnouncementAudience"];
                    };
                };
            };
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["AnnouncementReach"];
                    };
                };
                /** @description OK */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/announcements/{id}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** @description **呼叫方式**：瀏覽器、Keyway CLI、API 權杖（`announcements:read`）　**限流**：不限 */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    id: string;
                };
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["Announcement"];
                    };
                };
                /** @description OK */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        put?: never;
        post?: never;
        /**
         * @description The author or an administrator deletes it, with its inbox items. Never refused otherwise.
         *
         *     **呼叫方式**：瀏覽器、Keyway CLI、API 權杖（`announcements:write`）　**限流**：不限
         */
        delete: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    id: string;
                };
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["Ok"];
                    };
                };
                /** @description OK */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        options?: never;
        head?: never;
        /**
         * @description The author edits the text, category, maintenance window, expiry and (administrators) the pin. The audience and push are fixed once posted; nobody is notified again.
         *
         *     **呼叫方式**：瀏覽器、Keyway CLI、API 權杖（`announcements:write`）　**限流**：不限
         */
        patch: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    id: string;
                };
                cookie?: never;
            };
            /** @description OK */
            requestBody?: {
                content: {
                    "application/json": components["schemas"]["UpdateAnnouncement"];
                };
            };
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["Ok"];
                    };
                };
                /** @description OK */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        trace?: never;
    };
    "/api/v1/announcements/{id}/deletion": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * @description What deleting takes with it (recipients' inbox items, unsent pushes).
         *
         *     **呼叫方式**：瀏覽器、Keyway CLI、API 權杖（`announcements:read`）　**限流**：不限
         */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    id: string;
                };
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["AnnouncementDeletion"];
                    };
                };
                /** @description OK */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/announcements/{id}/read": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * @description Marks it read (and its inbox item).
         *
         *     **呼叫方式**：瀏覽器、Keyway CLI、API 權杖（`announcements:read`）　**限流**：不限
         */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    id: string;
                };
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["Ok"];
                    };
                };
                /** @description OK */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
                /** @description OK */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/announcements/read-all": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * @description Marks every unread announcement read (and their inbox items).
         *
         *     **呼叫方式**：瀏覽器、Keyway CLI、API 權杖（`announcements:read`）　**限流**：不限
         */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["AnnouncementsMarked"];
                    };
                };
                /** @description OK */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ApiError"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
}
export type webhooks = Record<string, never>;
export interface components {
    schemas: {
        Ok: {
            /** @enum {boolean} */
            ok: true;
        };
        KeywayVersion: {
            version: string | null;
        };
        ApiError: {
            error: string;
        };
        EmailSignIn: {
            enabled: boolean;
            siteKey: string | null;
        };
        StartEmail: {
            identity: string;
        };
        User: {
            /** Format: uuid */
            id: string;
            username: string;
            /** Format: email */
            email: string;
            displayName: string;
            /** @enum {string} */
            status: "PENDING" | "ACTIVE" | "DISABLED";
            roles: string[];
            recoveryRequired?: boolean;
            /** @enum {string|null} */
            nasTier?: "MEMBER" | "ADMIN" | null;
            emailVerified?: boolean;
        };
        MfaRequired: {
            /** @enum {string} */
            mfa: "required";
        };
        VerifyEmail: {
            identity: string;
            code: string;
        };
        GuestSignInInfo: {
            app: {
                name: string;
                host: string;
                /** Format: uuid */
                entryId: string;
            };
            audiences: {
                members: boolean;
                externals: boolean;
            };
            optional: boolean;
            returnUrl: string;
            memberLoginUrl: string;
            welcomeText: string | null;
            contactEmail: string | null;
            /** @enum {string} */
            nameMode: "OFF" | "OPTIONAL" | "REQUIRED";
            stay: {
                choices: number[];
                default: number;
            };
            guest: {
                email: string;
                name: string | null;
            } | null;
        };
        GuestCodeSent: {
            /** @enum {boolean} */
            ok: true;
            resendAfter: number;
        };
        GuestNext: {
            /** @enum {string} */
            next: "redirect";
            /** Format: uri */
            url: string;
        } | {
            /** @enum {string} */
            next: "name";
            f?: string;
            required: boolean;
        } | {
            /** @enum {string} */
            next: "request";
            f?: string;
            /** @enum {string} */
            status: "none" | "pending" | "declined";
        } | {
            /** @enum {string} */
            next: "denied";
        } | {
            /** @enum {string} */
            next: "member_email";
        };
        GuestCodeError: {
            /** @enum {string} */
            error: "invalid_code" | "code_expired" | "too_many_attempts" | "invalid_flow" | "rate_limited";
            remaining?: number;
        };
        GuestLinkInfo: {
            app: string;
            email: string;
            sameBrowser: boolean;
            stay: {
                choices: number[];
                default: number;
            };
        };
        GuestMe: {
            email: string;
            name: string | null;
            /** Format: date-time */
            expiresAt: string;
            persistent: boolean;
            apps: {
                name: string;
                url: string;
                /** Format: date-time */
                expiresAt: string | null;
            }[];
        };
        PasskeyOptions: {
            /** Format: uuid */
            challengeId: string;
            options: {
                challenge: string;
            };
        };
        PasskeyAssertion: {
            /** Format: uuid */
            challengeId: string;
            credential: {
                id: string;
                rawId: string;
                /** @enum {string} */
                type: "public-key";
                response: {
                    clientDataJSON: string;
                    attestationObject?: string;
                    authenticatorData?: string;
                    signature?: string;
                    transports?: string[];
                } & {
                    [key: string]: unknown;
                };
                clientExtensionResults: {
                    [key: string]: unknown;
                };
            } & {
                [key: string]: unknown;
            };
        };
        MfaVerify: {
            code?: string;
            recoveryCode?: string;
        };
        OAuthProvider: {
            /** @enum {string} */
            provider: "github" | "discord";
            configured: boolean;
        };
        OAuthRedirect: {
            /** Format: uri */
            url: string;
        };
        StartOAuth: {
            /** @enum {string} */
            purpose: "login" | "link" | "reauth";
            returnTo?: string;
            popup?: string;
        };
        OpenInvite: {
            open: {
                /** @enum {string} */
                purpose: "ACTIVATE" | "RECOVERY";
                /** Format: date-time */
                expiresAt: string;
                /** Format: date-time */
                createdAt: string;
            } | null;
        };
        InviteLink: {
            /** Format: uri */
            url: string;
            /** Format: date-time */
            expiresAt: string;
            /** @enum {string} */
            purpose: "ACTIVATE" | "RECOVERY";
            /** @enum {string|null} */
            emailed: "sent" | "failed" | null;
        };
        IssueInvite: {
            /** @default false */
            sendEmail: boolean;
        };
        Invitation: {
            username: string;
            displayName: string;
            /** @enum {string} */
            purpose: "ACTIVATE" | "RECOVERY";
            /** Format: date-time */
            expiresAt: string;
            providers: ("github" | "discord")[];
        };
        Me: components["schemas"]["User"] & {
            tabBar: components["schemas"]["TabBar"];
        };
        TabBar: {
            workspace: ("/account" | "/" | "/notifications" | "/services/apps" | "/announcements" | "/status" | "/services/routes")[];
            console: ("/admin" | "/" | "/admin/users" | "/admin/apps" | "/admin/routes" | "/admin/nas" | "/admin/tokens" | "/admin/notifications" | "/admin/roles" | "/admin/sign-in" | "/admin/sync" | "/admin/audit")[];
        };
        Session: {
            /** Format: uuid */
            id: string;
            /** @enum {string} */
            authMethod: "INVITE" | "EMAIL" | "PASSKEY" | "GITHUB" | "DISCORD" | "DEVICE";
            approvedBy: string | null;
            acceptsSignInRequests: boolean | null;
            device: string;
            ipAddress: string | null;
            /** Format: date-time */
            createdAt: string;
            /** Format: date-time */
            expiresAt: string;
            current: boolean;
        };
        ChangeUsername: {
            username: string;
            expectedUsername: string;
        };
        EmailChangePending: {
            pending: {
                email: string;
                /** Format: date-time */
                expiresAt: string;
            } | null;
        };
        EmailChangeStarted: {
            email: string;
            /** Format: date-time */
            expiresAt: string;
        };
        EmailChangeRequest: {
            /** Format: email */
            email: string;
        };
        EmailChanged: {
            email: string;
        };
        ClientSlowRequest: {
            /** @enum {string} */
            kind: "api" | "chunk" | "asset";
            /** @enum {string} */
            method: "GET" | "HEAD" | "POST" | "PUT" | "PATCH" | "DELETE";
            path: components["schemas"]["ClientDiagnosticPath"];
            status: number | null;
            pending: boolean;
            durationMs: number;
            timing: {
                queued: number;
                dns: number;
                connect: number;
                tls: number;
                ttfb: number;
                download: number;
                /** @enum {string} */
                protocol: "http/1.0" | "http/1.1" | "h2" | "h3" | "other";
                transferSize: number;
            } | null;
            serviceWorker: boolean;
            /** @enum {string} */
            visibility: "visible" | "hidden";
            online: boolean;
            inflight: number;
            /** @enum {string} */
            page: "/" | "/account" | "/account/nas" | "/account/notifications" | "/account/app-consents" | "/notifications" | "/announcements" | "/status" | "/security" | "/security/passkeys" | "/security/authenticator" | "/security/linked" | "/security/sessions" | "/security/tokens" | "/services/apps" | "/services/routes" | "/admin" | "/admin/users" | "/admin/apps" | "/admin/routes" | "/admin/nas" | "/admin/tokens" | "/admin/notifications" | "/admin/roles" | "/admin/sign-in" | "/admin/sync" | "/admin/audit" | "/docs/gateway";
        };
        /** @enum {string} */
        ClientDiagnosticPath: "/api/v1/admin/automation-accounts" | "/api/v1/admin/automation-accounts/:id" | "/api/v1/admin/automation-accounts/:id/key" | "/api/v1/admin/automation-accounts/:id/revoke" | "/api/v1/me/cli-sessions" | "/api/v1/me/cli-sessions/:id/revoke" | "/api/v1/admin/app-routes/:id/externals" | "/api/v1/admin/app-routes/:id/externals/patterns" | "/api/v1/admin/app-routes/:id/externals/patterns/:id/delete" | "/api/v1/admin/app-routes/:id/guests" | "/api/v1/admin/app-routes/:id/guests/:id" | "/api/v1/admin/app-routes/:id/guests/:id/revoke" | "/api/v1/admin/app-routes/:id/guests/:id/restore" | "/api/v1/admin/app-routes/:id/guests/:id/sessions/revoke" | "/api/v1/admin/app-routes/:id/guests/:id/delete" | "/api/v1/admin/app-routes/:id/access-requests" | "/api/v1/admin/app-routes/:id/access-requests/:id/approve" | "/api/v1/admin/app-routes/:id/access-requests/:id/decline" | "/api/v1/admin/route-drafts/options" | "/api/v1/admin/route-drafts" | "/api/v1/admin/route-drafts/preview" | "/api/v1/admin/route-drafts/:id" | "/api/v1/auth/email/start" | "/api/v1/auth/email/verify" | "/api/v1/auth/sign-in/start" | "/api/v1/auth/sign-in/requests/:id" | "/api/v1/auth/sign-in/requests/:id/email" | "/api/v1/auth/sign-in/requests/:id/devices" | "/api/v1/me/sign-in-requests" | "/api/v1/me/sign-in-requests/:id" | "/api/v1/me/sign-in-requests/:id/options" | "/api/v1/me/sign-in-requests/:id/approve" | "/api/v1/me/sign-in-requests/:id/deny" | "/api/v1/me/security/device-approval" | "/api/v1/me/sessions/current/sign-in-requests" | "/api/v1/me/sessions/:id/sign-in-requests" | "/api/v1/auth/logout" | "/api/v1/auth/passkey/options" | "/api/v1/auth/passkey/verify" | "/api/v1/auth/mfa/verify" | "/api/v1/auth/oauth/:id/start" | "/api/v1/status/monitoring" | "/api/v1/status/monitoring/:id" | "/api/v1/status/incidents" | "/api/v1/me/onboarding" | "/api/v1/version" | "/api/v1/admin/alerts/active" | "/api/v1/admin/notification-log" | "/api/v1/me/notification-log" | "/api/v1/me" | "/api/v1/me/sessions" | "/api/v1/me/sessions/revoke-all" | "/api/v1/me/sessions/:id/revoke" | "/api/v1/me/email" | "/api/v1/me/email/verify" | "/api/v1/me/personal-prefix" | "/api/v1/me/personal-prefix/preview" | "/api/v1/me/username" | "/api/v1/me/client-diagnostics" | "/api/v1/admin/app-routes/custom-host-check" | "/api/v1/me/client-errors" | "/api/v1/me/app-consents" | "/api/v1/me/app-consents/:id/revoke" | "/api/v1/me/passkeys" | "/api/v1/me/passkeys/:id" | "/api/v1/me/passkeys/:id/revoke" | "/api/v1/me/passkeys/options" | "/api/v1/me/passkeys/verify" | "/api/v1/me/identities" | "/api/v1/me/identities/:id/unlink" | "/api/v1/me/mfa" | "/api/v1/me/mfa/totp/setup" | "/api/v1/me/mfa/totp/confirm" | "/api/v1/me/mfa/totp/disable" | "/api/v1/me/mfa/recovery-codes" | "/api/v1/me/reauth" | "/api/v1/me/reauth/email/start" | "/api/v1/me/reauth/email/verify" | "/api/v1/me/reauth/passkey/options" | "/api/v1/me/reauth/passkey/verify" | "/api/v1/me/reauth/mfa/verify" | "/api/v1/me/directory-settings" | "/api/v1/me/tab-bar" | "/api/v1/me/nas" | "/api/v1/me/nas/password-strength" | "/api/v1/me/nas/password" | "/api/v1/me/nas/password/vault/options" | "/api/v1/me/nas/password/vault" | "/api/v1/me/nas/password/reveal/options" | "/api/v1/me/nas/password/reveal" | "/api/v1/apps" | "/api/v1/apps/:id/favorite" | "/api/v1/apps/:id/opened" | "/api/v1/admin/apps/:id/owner-candidates" | "/api/v1/admin/apps/:id/position" | "/api/v1/admin/app-routes/:id/heartbeat" | "/api/v1/admin/app-routes/publish" | "/api/v1/admin/apps" | "/api/v1/admin/app-categories" | "/api/v1/admin/apps/:id/enable" | "/api/v1/admin/apps/:id" | "/api/v1/admin/apps/:id/disable" | "/api/v1/admin/apps/:id/deletion" | "/api/v1/admin/apps/:id/delete" | "/api/v1/admin/apps/:id/links" | "/api/v1/admin/apps/:id/links/:id" | "/api/v1/admin/apps/:id/links/:id/delete" | "/api/v1/admin/apps/:id/links/order" | "/api/v1/admin/apps/:id/icon" | "/api/v1/admin/apps/:id/icon/remove" | "/api/v1/admin/apps/:id/links/:id/icon/remove" | "/api/v1/admin/apps/:id/icon/preset" | "/api/v1/admin/apps/:id/links/:id/icon" | "/api/v1/admin/apps/:id/links/:id/icon/preset" | "/api/v1/admin/apps/:id/sso" | "/api/v1/admin/apps/:id/sso/secret" | "/api/v1/admin/apps/:id/sso/rotate" | "/api/v1/admin/apps/:id/sso/revoke" | "/api/v1/admin/app-routes" | "/api/v1/admin/app-routes/:id" | "/api/v1/admin/app-routes/:id/delete" | "/api/v1/admin/app-routes/networks" | "/api/v1/admin/app-routes/networks/:id/deletion" | "/api/v1/admin/app-routes/networks/:id/delete" | "/api/v1/admin/app-routes/probe" | "/api/v1/admin/app-routes/probe/:id" | "/api/v1/admin/app-routes/:id/history" | "/api/v1/admin/app-routes/:id/revert" | "/api/v1/admin/app-routes/sync" | "/api/v1/admin/app-routes/:id/access-preview" | "/api/v1/admin/app-routes/:id/sessions/revoke" | "/api/v1/admin/app-routes/:id/sso" | "/api/v1/admin/app-routes/:id/sso/unlink" | "/api/v1/me/api-tokens" | "/api/v1/me/api-tokens/:id/rotate" | "/api/v1/me/api-tokens/:id/revoke-previous" | "/api/v1/me/api-tokens/:id/revoke" | "/api/v1/admin/api-tokens" | "/api/v1/admin/api-tokens/:id/revoke" | "/api/v1/me/access-tokens" | "/api/v1/me/access-tokens/:id/rotate" | "/api/v1/me/access-tokens/:id/revoke-previous" | "/api/v1/me/access-tokens/:id/revoke" | "/api/v1/admin/access-tokens" | "/api/v1/admin/access-tokens/:id" | "/api/v1/admin/access-tokens/:id/rotate" | "/api/v1/admin/access-tokens/:id/revoke-previous" | "/api/v1/admin/access-tokens/:id/revoke" | "/api/v1/admin/app-routes/:id/service-tokens" | "/api/v1/admin/app-routes/:id/service-tokens/:id/rotate" | "/api/v1/admin/app-routes/:id/service-tokens/:id/revoke-previous" | "/api/v1/admin/app-routes/:id/service-tokens/:id/revoke" | "/api/v1/notifications" | "/api/v1/notifications/unread-count" | "/api/v1/notifications/read-count" | "/api/v1/notifications/read" | "/api/v1/notifications/read-all" | "/api/v1/notifications/restore" | "/api/v1/notifications/archive" | "/api/v1/notifications/archive-read" | "/api/v1/me/notification-preferences" | "/api/v1/me/push-subscriptions" | "/api/v1/me/push-subscriptions/:id" | "/api/v1/me/push-subscriptions/:id/test" | "/api/v1/announcements" | "/api/v1/announcements/unread-count" | "/api/v1/announcements/:id" | "/api/v1/announcements/:id/read" | "/api/v1/announcements/read-all" | "/api/v1/announcements/options" | "/api/v1/announcements/reach" | "/api/v1/announcements/:id/deletion" | "/api/v1/admin/roles" | "/api/v1/admin/roles/:id" | "/api/v1/admin/roles/:id/members" | "/api/v1/admin/roles/:id/members/:id" | "/api/v1/admin/roles/:id/deletion" | "/api/v1/admin/roles/:id/delete" | "/api/v1/admin/users/:id/deletion" | "/api/v1/admin/users/:id/delete" | "/api/v1/admin/user-deletion-follow-ups" | "/api/v1/admin/user-deletion-follow-ups/:id/resolve" | "/api/v1/admin/users/:id/personal-prefix" | "/api/v1/admin/users/:id/personal-prefix/preview" | "/api/v1/admin/personal-prefixes" | "/api/v1/admin/personal-prefixes/:id/release" | "/api/v1/admin/users" | "/api/v1/admin/users/:id" | "/api/v1/admin/users/:id/username" | "/api/v1/admin/users/:id/email" | "/api/v1/admin/users/:id/invite-link" | "/api/v1/admin/users/:id/security" | "/api/v1/admin/users/:id/mfa/reset" | "/api/v1/admin/audit" | "/api/v1/admin/sign-in-protection" | "/api/v1/admin/sign-in-protection/blocks/:id/clear" | "/api/v1/admin/sign-in-protection/networks" | "/api/v1/admin/sign-in-protection/networks/:id/delete" | "/api/v1/admin/status" | "/api/v1/admin/sync-jobs" | "/api/v1/admin/sync" | "/api/v1/admin/sync/github/people" | "/api/v1/admin/sync/:id/refresh" | "/api/v1/admin/nas" | "/api/v1/admin/nas/connection" | "/api/v1/admin/nas/connection/probe-certificate" | "/api/v1/admin/nas/connection/test" | "/api/v1/admin/nas/connection/sync" | "/asset/script" | "/asset/style" | "/asset/font" | "/asset/other" | "/chunk/apps-page" | "/chunk/account-section" | "/chunk/nas-admin-page" | "/chunk/admin-tokens-page" | "/chunk/announcements-page" | "/chunk/inbox-page" | "/chunk/security-section" | "/chunk/recovery-screen" | "/chunk/users-page" | "/chunk/catalog-page" | "/chunk/sync-page" | "/chunk/notification-log-page" | "/chunk/status-page" | "/chunk/roles-page" | "/chunk/sign-in-protection-page" | "/chunk/audit-page" | "/chunk/gateway-docs-page" | "/chunk/console-overview";
        Passkey: {
            /** Format: uuid */
            id: string;
            nickname: string | null;
            provider: components["schemas"]["PasskeyProvider"];
            deviceType: string;
            backedUp: boolean;
            /** Format: date-time */
            createdAt: string;
            /** Format: date-time */
            lastUsedAt: string | null;
        };
        PasskeyProvider: {
            name: string;
            /** @enum {string} */
            kind: "platform" | "password_manager" | "browser";
        } | null;
        RenamePasskey: {
            nickname: string | null;
        };
        LinkedIdentity: {
            /** @enum {string} */
            provider: "github" | "discord";
            username: string;
            /** Format: date-time */
            createdAt: string;
            /** Format: date-time */
            lastUsedAt: string | null;
        };
        MfaStatus: {
            available: boolean;
            totpEnabled: boolean;
            /** Format: date-time */
            confirmedAt: string | null;
            recoveryCodesRemaining: number;
        };
        TotpSetup: {
            secret: string;
            uri: string;
        };
        RecoveryCodes: {
            codes: string[];
        };
        TotpCode: {
            code: string;
        };
        AppConsent: {
            /** Format: uuid */
            applicationId: string;
            name: string;
            owner: string;
            url: string;
            grantedAt: string;
        };
        ReauthStatus: {
            /** Format: date-time */
            recentUntil: string | null;
            passkey: boolean;
            email: string;
            emailCode: boolean;
            mfa: boolean;
            providers: ("github" | "discord")[];
        };
        ReauthResult: {
            /** Format: uuid */
            userId: string;
            /** Format: date-time */
            recentUntil: string;
        };
        ReauthEmail: {
            code: string;
        };
        ReauthMfa: {
            totpCode?: string;
            recoveryCode?: string;
        };
        PersonalPrefix: {
            prefix: string;
            suffixes: string[];
            wildcards: string[];
            routes: number;
        };
        PersonalPrefixPreview: {
            from: string;
            to: string;
            problem: string | null;
            routes: {
                /** Format: uuid */
                id: string;
                hostname: string;
                newHostname: string;
            }[];
        };
        PersonalPrefixChanged: {
            prefix: string;
            from: string;
            routes: {
                /** Format: uuid */
                id: string;
                hostname: string;
                newHostname: string;
            }[];
            receipt: {
                change: number | null;
                configVersion: number | null;
                generation: number;
            };
        };
        PersonalPrefixChange: {
            /** @description A DNS label: a-z, 0-9 and inner dashes, at most 63 characters. */
            prefix: string;
            /** @description A DNS label: a-z, 0-9 and inner dashes, at most 63 characters. */
            expectedPrefix: string;
        };
        PersonalPrefixOverview: {
            reserved: {
                prefix: string;
                createdAt: string;
            }[];
        };
        AppRouteLease: {
            /** @enum {string} */
            kind: "TEMPORARY" | "SERVICE";
            /** Format: date-time */
            expiresAt: string | null;
            /** Format: date-time */
            lastSeenAt: string | null;
            device: string | null;
        };
        AppRouteGone: {
            /** @enum {string} */
            error: "route_deleted";
            /** @enum {string} */
            reason: "deleted" | "lease_expired";
        };
        PublishedGatewayConfig: {
            version: number;
            routes: number;
        };
        PublishGatewayConfig: {
            expectedVersion?: number | null;
        };
        AppRoutesOverview: {
            configured: boolean;
            /** Format: ip */
            wanAddress: string | null;
            wanConfigured: boolean;
            allowAnyUpstream: boolean;
            suffix: string | null;
            internalSuffix: string | null;
            infraSuffix: string | null;
            zonesEnabled: boolean;
            zonesAllowed: boolean;
            namespace: string;
            customHosts: string[];
            roles: {
                key: string;
                label: string;
            }[];
            networks: components["schemas"]["UpstreamNetwork"][];
            routes: components["schemas"]["AppRoute"][];
            gateways: components["schemas"]["GatewayAgent"][];
            sync: components["schemas"]["GatewaySync"];
        };
        UpstreamNetwork: {
            /** Format: uuid */
            id: string;
            cidr: string;
            label: string;
            routes: number;
        };
        AppRoute: {
            /** Format: uuid */
            id: string;
            revision: number;
            /** Format: uuid */
            applicationId: string;
            name: string;
            hostnameLabel: string;
            hostname: string;
            /** @enum {string} */
            zone: "LAB" | "INFRA" | "MEMBER";
            namespace: string;
            customHost: string | null;
            /** @enum {string} */
            ingress: "INTERNAL" | "WAN";
            upstream: components["schemas"]["AppRouteUpstream"];
            enabled: boolean;
            accessPolicy: components["schemas"]["AppRouteAccessPolicy"];
            accessRoles: string[];
            sourceAllowlist: string[];
            listed: boolean;
            directoryRoles: string[];
            category: string;
            rules: (components["schemas"]["AppRouteRule"] & {
                /** Format: uuid */
                id: string;
            })[];
            tokenHeader: string | null;
            lease: components["schemas"]["AppRouteLease"] | null;
            /** Format: date-time */
            updatedAt: string;
        };
        AppRouteUpstream: {
            /** @enum {string} */
            scheme: "http" | "https";
            host: string;
            port: number;
            insecure: boolean;
        };
        AppRouteAccessPolicy: {
            /** @enum {string} */
            mode: "PUBLIC" | "SIGN_IN";
            /**
             * @default {
             *       "enabled": false
             *     }
             */
            externals: {
                enabled: boolean;
            };
            members: {
                enabled: boolean;
                rolesOnly: boolean;
            };
        };
        AppRouteRule: {
            prefix: string;
            methods: ("GET" | "HEAD" | "POST" | "PUT" | "PATCH" | "DELETE" | "OPTIONS")[];
            /** @enum {string} */
            mode: "PUBLIC" | "SSO" | "SSO_OR_TOKEN" | "TOKEN";
            /**
             * @default ANY
             * @enum {string}
             */
            audience: "ANY" | "MEMBERS" | "EXTERNALS";
        };
        GatewayAgent: {
            agentId: string;
            appliedVersion: number | null;
            /** Format: date-time */
            lastSeenAt: string;
            lastError: string | null;
            /** Format: date-time */
            certificateNotAfter: string | null;
            online: boolean;
            agentVersion: string | null;
        };
        GatewaySync: {
            cursor: string;
            configVersion: number | null;
            /** Format: date-time */
            configAt: string | null;
            generation: number;
            agents: {
                agentId: string;
                online: boolean;
                appliedVersion: number | null;
                accessGeneration: number | null;
                /** Format: date-time */
                lastSeenAt: string;
                lastError: string | null;
                routeErrors: {
                    /** Format: uuid */
                    routeId: string;
                    code: string;
                }[];
                agentVersion: string | null;
            }[];
            notServed: {
                /** Format: uuid */
                routeId: string;
                code: string;
            }[];
        };
        AppRouteChanged: components["schemas"]["AppRoute"] & {
            receipt: components["schemas"]["RouteChangeReceipt"];
        };
        RouteChangeReceipt: {
            revision: number;
            configVersion: number | null;
            generation: number;
            change?: number | null;
        };
        GatewayConfigInvalid: {
            /** @enum {string} */
            error: "gateway_config_invalid";
            problem: string;
            /** Format: uuid */
            routeId: string | null;
        };
        AppRouteInput: {
            name: string;
            hostnameLabel: string;
            /** @enum {string} */
            zone?: "LAB" | "INFRA" | "MEMBER";
            /**
             * @default WAN
             * @enum {string}
             */
            ingress: "INTERNAL" | "WAN";
            customHost?: string | null;
            upstream: components["schemas"]["AppRouteUpstream"];
            enabled: boolean;
            accessPolicy: components["schemas"]["AppRouteAccessPolicy"];
            accessRoles: string[];
            sourceAllowlist: string[];
            listed: boolean;
            directoryRoles: string[];
            /** @default 未分類 */
            category: string;
            rules?: components["schemas"]["AppRouteRule"][];
            tokenHeader?: string | null;
            /** @enum {string} */
            lease?: "temporary" | "service";
            leaseDevice?: string;
        };
        AppRouteConflict: {
            /** @enum {string} */
            error: "route_revision_conflict";
            conflictingFields: string[];
            by: {
                name: string;
            } | null;
            /** Format: date-time */
            at: string | null;
        };
        UpdateAppRoute: {
            name?: string;
            hostnameLabel?: string;
            /** @enum {string} */
            zone?: "LAB" | "INFRA" | "MEMBER";
            /** @enum {string} */
            ingress?: "INTERNAL" | "WAN";
            customHost?: string | null;
            upstream?: components["schemas"]["AppRouteUpstream"];
            enabled?: boolean;
            accessPolicy?: components["schemas"]["AppRouteAccessPolicy"];
            accessRoles?: string[];
            sourceAllowlist?: string[];
            listed?: boolean;
            directoryRoles?: string[];
            category?: string;
            rules?: components["schemas"]["AppRouteRule"][];
            tokenHeader?: string | null;
            expectedRevision: number;
        };
        RouteDeleted: {
            /** @enum {boolean} */
            ok: true;
            gatewayVersion: number | null;
            removalPending: boolean;
            receipt: components["schemas"]["RouteChangeReceipt"] | null;
        };
        DeleteAppRoute: {
            /** @default false */
            deleteSso: boolean;
        };
        CustomHostCheck: {
            host: string;
            /** Format: ip */
            expected: string;
            found: string[];
            ok: boolean;
            /** @enum {string|null} */
            reason: "missing" | "mismatch" | "unreachable" | null;
        };
        CustomHostCheckInput: {
            host: string;
            /** Format: uuid */
            routeId?: string;
        };
        UpstreamNetworkInput: {
            cidr: string;
            label: string;
        };
        UpstreamNetworkDeletion: {
            network: components["schemas"]["UpstreamNetwork"];
            unserved: {
                /** Format: uuid */
                id: string;
                hostname: string;
            }[];
        };
        UpstreamNetworkRemoved: {
            /** @enum {boolean} */
            ok: true;
            unserved: {
                /** Format: uuid */
                id: string;
                hostname: string;
            }[];
        };
        GatewayAgentReport: {
            agentId: string;
            appliedVersion: number | null;
            error: string | null;
            /** Format: date-time */
            certificateNotAfter: string | null;
            routeErrors?: {
                /** Format: uuid */
                routeId: string;
                code: string;
            }[];
            agentVersion?: string;
        };
        GatewayProbeAccepted: {
            /** Format: uuid */
            id: string;
        };
        GatewayProbeRateLimited: {
            /** @enum {string} */
            error: "rate_limited";
            retryAfter: number;
        };
        GatewayProbeInput: {
            host: string;
            port: number;
            /** @enum {string} */
            scheme: "http" | "https";
            insecure?: boolean;
            /** @default / */
            path: string;
            websocket?: boolean;
        };
        GatewayProbe: {
            /** Format: uuid */
            id: string;
            /** @enum {string} */
            status: "pending" | "done" | "expired";
            target: {
                /** @enum {string} */
                scheme: "http" | "https";
                host: string;
                port: number;
                insecure: boolean;
                path: string;
                websocket: boolean;
            };
            results: {
                gatewayId: string;
                gatewayName: string;
                /** @enum {string} */
                tcp: "ok" | "refused" | "timeout" | "unreachable" | "error";
                http: {
                    status: number;
                } | null;
                /** @enum {string|null} */
                tls: "ok" | "invalid" | null;
                /** @enum {string|null} */
                websocket: "ok" | "rejected" | "not_tested" | null;
                latencyMs: number | null;
            }[];
        };
        AppRouteHistory: {
            revisions: components["schemas"]["AppRouteRevision"][];
            nextCursor: number | null;
        };
        AppRouteRevision: {
            revision: number;
            changed: string[];
            /** @enum {string} */
            source: "WEB" | "REVERT" | "SYSTEM" | "MIGRATION" | "API";
            actor: {
                /** Format: uuid */
                id: string;
                name: string;
            } | null;
            /** Format: date-time */
            createdAt: string;
            snapshot: components["schemas"]["AppRouteSnapshot"];
        };
        AppRouteSnapshot: {
            /** @enum {number} */
            v: 1;
            /**
             * @default LAB
             * @enum {string}
             */
            zone: "LAB" | "INFRA" | "MEMBER";
            /** @default  */
            namespace: string;
            name: string;
            hostnameLabel: string;
            /** @enum {string} */
            ingress: "INTERNAL" | "WAN";
            /** @default null */
            customHost: string | null;
            upstream: components["schemas"]["AppRouteUpstream"];
            enabled: boolean;
            access: components["schemas"]["AppRouteAccessPolicy"];
            accessRoles: string[];
            sourceAllowlist: string[];
            listed: boolean;
            directoryRoles: string[];
            category: string;
            rules: components["schemas"]["AppRouteRule"][];
            tokenHeader: string | null;
        } | null;
        RevertAppRoute: {
            toRevision: number;
            expectedRevision: number;
        };
        RouteServiceTokens: {
            items: components["schemas"]["AccessToken"][];
        };
        AccessToken: {
            /** Format: uuid */
            id: string;
            name: string;
            prefix: string;
            /** @enum {string} */
            kind: "PERSONAL" | "SERVICE";
            owner: {
                /** Format: uuid */
                id: string;
                displayName: string;
                username: string;
            } | null;
            routes: components["schemas"]["AccessTokenRoute"][];
            scopes: ("GATEWAY" | "DIRECTORY")[];
            rateLimit: number | null;
            directoryRateLimit: number | null;
            /** Format: date-time */
            expiresAt: string | null;
            /** Format: date-time */
            revokedAt: string | null;
            /** Format: date-time */
            lastUsedAt: string | null;
            useCount: number;
            /** Format: date-time */
            rotatedAt: string | null;
            /** Format: date-time */
            previousValidUntil: string | null;
            /** Format: date-time */
            createdAt: string;
        };
        AccessTokenRoute: {
            /** Format: uuid */
            id: string;
            name: string;
            hostname: string;
        };
        CreatedAccessToken: {
            token: string;
            item: components["schemas"]["AccessToken"];
        };
        NewRouteServiceToken: {
            name: string;
            scopes: ("GATEWAY" | "DIRECTORY")[];
            /** @default null */
            rateLimit: number | null;
            /** @default null */
            directoryRateLimit: number | null;
            /**
             * Format: date-time
             * @default null
             */
            expiresAt: string | null;
        };
        RotateAccessToken: {
            /** @default 1 */
            overlapHours: number;
        };
        AccessPreview: {
            /** @enum {string} */
            outcome: "allowed" | "allowed_anonymous" | "sign_in_required" | "token_required" | "denied";
            identity: boolean;
            requirement: string;
            audience: string;
            rule: {
                /** Format: uuid */
                id: string;
                prefix: string;
                methods: string[];
            } | null;
            reasons: string[];
            subject: {
                /** @enum {string} */
                kind: "anonymous" | "member" | "guest";
                name: string | null;
            };
        };
        AccessPreviewInput: {
            who: {
                /** Format: uuid */
                userId: string;
            } | {
                /** Format: email */
                email: string;
            } | {
                /** @enum {boolean} */
                anonymous: true;
            };
            /** @default / */
            path: string;
            /**
             * @default GET
             * @enum {string}
             */
            method: "GET" | "HEAD" | "POST" | "PUT" | "PATCH" | "DELETE" | "OPTIONS";
        };
        RouteSessionsRevoked: {
            /** @enum {boolean} */
            ok: true;
            members: number;
            guests: number;
        };
        RouteExternals: {
            settings: components["schemas"]["ExternalSettings"];
            patterns: components["schemas"]["ExternalPattern"][];
            counts: {
                guests: number;
                pending: number;
                signedIn: number;
            };
        };
        ExternalSettings: {
            requestAccess: boolean;
            maxSessionSeconds: number;
            defaultSessionSeconds: number;
            /** @enum {string} */
            nameMode: "OFF" | "OPTIONAL" | "REQUIRED";
            welcomeText: string | null;
            /** Format: email */
            contactEmail: string | null;
            defaultGrantDays: number | null;
        };
        ExternalPattern: {
            /** Format: uuid */
            id: string;
            /** @enum {string} */
            effect: "ALLOW" | "DENY";
            pattern: string;
            note: string | null;
            broad: boolean;
        };
        GuestList: {
            items: components["schemas"]["RouteGuest"][];
        };
        RouteGuest: {
            /** Format: uuid */
            id: string;
            email: string;
            name: string | null;
            /** @enum {string} */
            source: "LIST" | "PATTERN" | "REQUEST" | "INVITE";
            /** @enum {string} */
            status: "active" | "expired" | "revoked";
            /** Format: date-time */
            expiresAt: string | null;
            /** Format: date-time */
            lastSignInAt: string | null;
            sessions: number;
            note: string | null;
            /** Format: date-time */
            createdAt: string;
        };
        GuestsAdded: {
            added: string[];
            existing: string[];
            invalid: string[];
            members: string[];
        };
        AddRouteGuests: {
            emails: string[];
            /** Format: date-time */
            expiresAt: string | null;
            notify: boolean;
            note?: string | null;
        };
        UpdateRouteGuest: {
            /** Format: date-time */
            expiresAt?: string | null;
            note?: string | null;
        };
        AccessRequestList: {
            items: components["schemas"]["RouteAccessRequest"][];
        };
        RouteAccessRequest: {
            /** Format: uuid */
            id: string;
            email: string;
            name: string | null;
            message: string | null;
            /** Format: date-time */
            createdAt: string;
        };
        ProxyRoutePlannerOptions: {
            suffixes: string[];
            upstreams: {
                key: string;
                origin: string;
            }[];
            configured: boolean;
        };
        ProxyRouteDraft: components["schemas"]["ProxyRouteDraftInput"] & {
            /** Format: uuid */
            id: string;
            revision: number;
            hostname: string;
            /** @enum {string} */
            state: "DRAFT_NOT_PUBLISHED";
            upstreamOrigin: string;
            /** Format: date-time */
            createdAt: string;
            /** Format: date-time */
            updatedAt: string;
        };
        ProxyRouteDraftInput: {
            name: string;
            hostnameLabel: string;
            suffix: string;
            upstreamKey: string;
        };
        ProxyRouteDraftPreview: {
            /** @enum {string} */
            baseline: "EMPTY_DRAFT" | "SAVED_DRAFT";
            baselineRevision: number | null;
            changes: {
                /** @enum {string} */
                field: "name" | "hostname" | "upstream";
                from: string | null;
                to: string;
            }[];
            targetHostname: string;
            targetUpstreamOrigin: string;
            /** @enum {string} */
            publishedState: "NOT_QUERIED";
            /** @enum {boolean} */
            wouldPublish: false;
            notChecked: ("DNS" | "TLS" | "TRAEFIK" | "UPSTREAM_REACHABILITY")[];
        };
        PreviewProxyRouteDraft: {
            name: string;
            hostnameLabel: string;
            suffix: string;
            upstreamKey: string;
            /** Format: uuid */
            id?: string;
        };
        UpdateProxyRouteDraft: {
            name: string;
            hostnameLabel: string;
            suffix: string;
            upstreamKey: string;
            expectedRevision: number;
        };
        AppDeletion: {
            app: {
                /** Format: uuid */
                id: string;
                slug: string;
                name: string;
                /** @enum {string} */
                type: "BOOKMARK" | "OIDC" | "SAML" | "FORWARD_AUTH";
            };
            route: {
                /** Format: uuid */
                id: string;
                hostname: string;
                served: boolean;
            } | null;
            linkedSignIn: {
                /** Format: uuid */
                id: string;
                slug: string;
                name: string;
            } | null;
            signInFor: {
                /** Format: uuid */
                id: string;
                hostname: string;
            } | null;
            sso: {
                /** @enum {string} */
                protocol: "OIDC" | "SAML";
            } | null;
            links: number;
            accessRoles: number;
            directoryRoles: number;
            preferences: number;
            icon: boolean;
            warnings: string[];
        };
        AppDeleted: {
            /** @enum {boolean} */
            ok: true;
            gatewayVersion: number | null;
            removalPending: boolean;
        };
        RouteSsoLink: {
            /** Format: uuid */
            applicationId: string;
        };
        DirectorySettings: {
            showRecent: boolean;
        };
        DirectoryApplication: components["schemas"]["Application"] & {
            favorite: boolean;
            /** Format: date-time */
            lastOpenedAt: string | null;
            maintenance: components["schemas"]["ApplicationMaintenance"];
            /** Format: uuid */
            iconId: string | null;
            links: components["schemas"]["DirectoryLink"][];
            /**
             * @description category: under its category; member: no category, owned by a person or a team role (成員的應用); uncategorized: no category, managed by administrators (未分類). Lists show categories, then 成員的應用, then 未分類.
             * @enum {string}
             */
            section: "category" | "member" | "uncategorized";
            owner: components["schemas"]["AppOwner"];
            /** @description Order within its section (then by name). */
            sortOrder: number;
        };
        ApplicationMaintenance: {
            reason: string;
            /** Format: uri */
            alternativeUrl: string | null;
        } | null;
        DirectoryLink: {
            /** Format: uuid */
            id: string;
            label: string;
            /** Format: uri */
            url: string;
            /**
             * Format: uuid
             * @description The link's icon (GET /api/v1/apps/{id}/links/{linkId}/icon).
             */
            iconId: string | null;
            iconGlyph: components["schemas"]["IconGlyph"];
        };
        /** @description Set when the icon has no background: draw this glyph on the chip instead of the image. */
        IconGlyph: {
            icon: string;
            color: string | null;
        } | null;
        /** @description Who owns the app: a person or a role. */
        AppOwner: {
            /** @enum {string} */
            kind: "person";
            /** Format: uuid */
            id: string;
            name: string;
        } | {
            /** @enum {string} */
            kind: "role";
            /** Format: uuid */
            id: string;
            key: string;
            name: string;
        } | null;
        Application: {
            /** Format: uuid */
            id: string;
            slug: string;
            name: string;
            description: string;
            category: string;
            /** @enum {string} */
            type: "BOOKMARK" | "OIDC" | "SAML" | "FORWARD_AUTH";
            /** Format: uri */
            url: string;
        };
        FavoriteApplication: {
            favorite: boolean;
        };
        TabBarUpdate: {
            /** @enum {string} */
            context: "workspace";
            tabs: ("/account" | "/" | "/notifications" | "/services/apps" | "/announcements" | "/status" | "/services/routes")[];
        } | {
            /** @enum {string} */
            context: "console";
            tabs: ("/admin" | "/" | "/admin/users" | "/admin/apps" | "/admin/routes" | "/admin/nas" | "/admin/tokens" | "/admin/notifications" | "/admin/roles" | "/admin/sign-in" | "/admin/sync" | "/admin/audit")[];
        };
        AutomationChallenge: {
            /** Format: uuid */
            challengeId: string;
            challenge: string;
            /** Format: date-time */
            expiresAt: string;
        };
        AutomationChallengeRequest: {
            username: string;
            keyId: string;
        };
        CreatedAutomationAccount: components["schemas"]["User"] & {
            key: components["schemas"]["AutomationKey"];
        };
        AutomationKey: {
            keyId: string;
            label: string;
            /** Format: date-time */
            createdAt: string;
            /** Format: date-time */
            lastUsedAt: string | null;
            /** Format: date-time */
            revokedAt: string | null;
        };
        CreateAutomationAccount: {
            username: string;
            displayName: string;
            /**
             * @default [
             *       "member"
             *     ]
             */
            roles: ("member" | "admin")[];
            /** @description base64url (no padding) of the raw 32-byte Ed25519 public key. */
            publicKey: string;
            keyLabel: string;
        };
        AutomationAccount: {
            keys: components["schemas"]["AutomationKey"][];
            activeSessions: number;
        };
        AutomationKeyInput: {
            /** @description base64url (no padding) of the raw 32-byte Ed25519 public key. */
            publicKey: string;
            keyLabel: string;
        };
        CliConfig: {
            /** Format: uri */
            issuer: string | null;
            /** @enum {string} */
            clientId: "keyway-cli";
            /** Format: uri */
            portalResource: string;
            /** Format: uri */
            websiteResource: string | null;
            /** Format: uri */
            websiteApiBase: string | null;
        };
        CliSessionList: {
            items: components["schemas"]["CliSession"][];
        };
        CliSession: {
            /** Format: uuid */
            id: string;
            deviceLabel: string | null;
            /** Format: date-time */
            createdAt: string;
            /** Format: date-time */
            lastUsedAt: string | null;
            current: boolean;
        };
        CliSessionRevoked: {
            /** @enum {boolean} */
            ok: true;
        };
        AlertWebhookResult: {
            received: number;
            ignored: number;
            notified: number;
        };
        ActiveAlerts: {
            items: {
                id: string;
                /** @enum {string} */
                severity: "critical" | "warning";
                title: string;
                summary: string;
                count: number;
                /** Format: date-time */
                since: string;
            }[];
        };
        ServiceMonitoring: {
            /** @enum {boolean} */
            configured: false;
        } | {
            /** @enum {boolean} */
            configured: true;
            /** @enum {string} */
            view: "member";
            services: {
                name: string;
                /** @enum {string} */
                state: "up" | "down" | "unknown";
            }[];
        } | {
            /** @enum {boolean} */
            configured: true;
            /** @enum {string} */
            view: "admin";
            /** Format: date-time */
            checkedAt: string;
            /** Format: date-time */
            historyEnd: string;
            historyStepSeconds: number;
            trendStepSeconds: number;
            services: components["schemas"]["ServiceSummary"][];
        };
        ServiceSummary: {
            id: string;
            name: string;
            /** @enum {string} */
            state: "up" | "down" | "unknown";
            uptime: {
                day: number | null;
                week: number | null;
                month: number | null;
            };
            /** @description Server response time (blackbox processing + transfer phases), latest probe */
            latencyMs: number | null;
            /** @description 95th percentile of the server response time over 24 hours */
            latencyP95Ms: number | null;
            /** @description Whole probe time of the latest probe, including DNS and a new TCP/TLS connection */
            totalMs: number | null;
            /** Format: date-time */
            certExpiresAt: string | null;
            /** @description Share of successful probes per history slot, oldest first; null where no data */
            history: (number | null)[];
            /** @description Average response time (ms) per trend slot, oldest first; null where no data */
            latencyTrend: (number | null)[];
        };
        IncidentLog: {
            /** Format: date-time */
            checkedAt: string;
            /** Format: date-time */
            since: string;
            stepSeconds: number;
            incidents: {
                /** Format: date-time */
                start: string;
                /**
                 * Format: date-time
                 * @description null while ongoing
                 */
                end: string | null;
                seconds: number;
                serviceId: string;
                serviceName: string;
            }[];
            truncated: boolean;
        };
        ServiceDetail: {
            id: string;
            name: string;
            /** @enum {string} */
            state: "up" | "down" | "unknown";
            uptime: {
                day: number | null;
                week: number | null;
                month: number | null;
            };
            /** @description Server response time (blackbox processing + transfer phases), latest probe */
            latencyMs: number | null;
            /** @description 95th percentile of the server response time over 24 hours */
            latencyP95Ms: number | null;
            /** @description Whole probe time of the latest probe, including DNS and a new TCP/TLS connection */
            totalMs: number | null;
            /** Format: date-time */
            certExpiresAt: string | null;
            /** @description Share of successful probes per history slot, oldest first; null where no data */
            history: (number | null)[];
            /** @description Average response time (ms) per trend slot, oldest first; null where no data */
            latencyTrend: (number | null)[];
            /** Format: date-time */
            checkedAt: string;
            /** @enum {string} */
            range: "24h" | "7d" | "30d";
            stepSeconds: number;
            latency: {
                /** @description Median server response time (ms) per slot, oldest first; null where no data */
                p50: (number | null)[];
                /** @description 95th percentile server response time (ms) per slot, oldest first; null where no data */
                p95: (number | null)[];
            };
            total: {
                /** @description Median whole probe time (ms) per slot, oldest first; null where no data */
                p50: (number | null)[];
                /** @description 95th percentile whole probe time (ms) per slot, oldest first; null where no data */
                p95: (number | null)[];
            };
            /** @description Average time (ms) of each request phase over the range */
            phasesMs: {
                resolve: number | null;
                connect: number | null;
                tls: number | null;
                processing: number | null;
                transfer: number | null;
            };
            /** @description Share of successful probes per slot, oldest first; null where no data */
            availability: (number | null)[];
            incidents: {
                /** Format: date-time */
                start: string;
                /**
                 * Format: date-time
                 * @description null while ongoing
                 */
                end: string | null;
                seconds: number;
            }[];
            incidentStepSeconds: number;
            /** Format: date-time */
            lastChangeAt: string | null;
        };
        Onboarding: {
            version: number;
            show: boolean;
            /** @enum {string|null} */
            outcome: "completed" | "dismissed" | null;
            github: {
                organization: string;
                invites: boolean;
            } | null;
            appRouteSuffix: string | null;
            appRouteInternalSuffix: string | null;
        };
        SaveOnboarding: {
            version: number;
            /** @enum {string} */
            outcome: "completed" | "dismissed";
        };
        Roles: {
            roles: components["schemas"]["Role"][];
        };
        Role: {
            /** Format: uuid */
            id: string;
            key: string;
            name: string;
            team: boolean;
            members: number;
        };
        RoleInput: {
            name: string;
        };
        RoleDetail: components["schemas"]["Role"] & {
            people: {
                /** Format: uuid */
                id: string;
                name: string;
                username: string;
                /** @enum {string} */
                status: "PENDING" | "ACTIVE" | "DISABLED";
            }[];
        };
        RoleMemberInput: {
            /** Format: uuid */
            userId: string;
        };
        RoleDeletion: {
            name: string;
            members: number;
            ownedApps: {
                /** Format: uuid */
                id: string;
                name: string;
            }[];
            accessApps: {
                /** Format: uuid */
                id: string;
                name: string;
            }[];
            directoryApps: {
                /** Format: uuid */
                id: string;
                name: string;
            }[];
            links: {
                /** Format: uuid */
                id: string;
                name: string;
            }[];
        };
        UserPage: {
            items: components["schemas"]["UserListItem"][];
            /** Format: uuid */
            nextCursor: string | null;
            /** @description Accounts matching the filters, all pages */
            total: number;
        };
        UserListItem: components["schemas"]["User"] & {
            /** @description Registered passkeys */
            passkeys: number;
            /** Format: date-time */
            createdAt: string;
        };
        CreatedUser: components["schemas"]["User"] & {
            inviteLink: {
                /** Format: uri */
                url: string;
                /** Format: date-time */
                expiresAt: string;
                /** @enum {string|null} */
                emailed: "sent" | "failed" | null;
            };
        };
        CreateUser: {
            username: string;
            /** Format: email */
            email: string;
            displayName: string;
            roles: ("member" | "admin")[];
            /**
             * @default null
             * @enum {string|null}
             */
            nasTier: "MEMBER" | "ADMIN" | null;
            /** @default false */
            sendEmail: boolean;
        };
        UpdateUser: {
            /** @enum {string} */
            status?: "PENDING" | "ACTIVE" | "DISABLED";
            roles?: ("member" | "admin")[];
            expectedRoles?: string[];
            /** @enum {string|null} */
            nasTier?: "MEMBER" | "ADMIN" | null;
            /** @enum {string|null} */
            expectedNasTier?: "MEMBER" | "ADMIN" | null;
        };
        ChangeUserEmail: {
            /** Format: email */
            email: string;
            /** Format: email */
            expected: string;
        };
        UserDeletion: {
            user: {
                /** Format: uuid */
                id: string;
                username: string;
                displayName: string;
                /** @enum {string} */
                kind: "PERSON";
            };
            self: boolean;
            lastAdmin: boolean;
            sessions: number;
            cliSessions: number;
            passkeys: number;
            apiTokens: number;
            accessTokens: number;
            pushDevices: number;
            announcements: number;
            roles: string[];
            signInLinks: string[];
            apps: {
                /** Format: uuid */
                id: string;
                slug: string;
                name: string;
            }[];
            nas: {
                username: string;
                uid: number | null;
                /** @enum {string} */
                action: "notice" | "disable";
                status: string;
            } | null;
        };
        UserDeleted: {
            /** @enum {boolean} */
            ok: true;
            /** @enum {string} */
            nasAction: "none" | "notice" | "disabled";
            followUp: boolean;
        };
        UserDeletionFollowUps: {
            items: components["schemas"]["UserDeletionFollowUp"][];
        };
        UserDeletionFollowUp: {
            /** Format: uuid */
            userId: string;
            username: string;
            /** Format: date-time */
            deletedAt: string;
            nas: {
                username: string;
                uid: number | null;
                /** @enum {string} */
                action: "notice" | "disabled";
            } | null;
            identities: {
                provider: string;
                providerUserId: string;
                username: string;
            }[];
        };
        UserSecurity: {
            totpEnabled: boolean;
            recoveryCodesRemaining: number;
            passkeys: number;
            identities: ("github" | "discord")[];
            activeSessions: number;
        };
        ResetMfa: {
            reason: string;
        };
        AuditEvent: {
            /** Format: uuid */
            id: string;
            /** Format: uuid */
            actorId: string | null;
            actorName: string | null;
            action: string;
            targetType: string;
            targetId: string | null;
            outcome: string;
            /** Format: date-time */
            createdAt: string;
        };
        SignInStarted: {
            /** Format: uuid */
            requestId: string;
            number: number;
            /** Format: date-time */
            expiresAt: string;
        };
        SignInDevicesAsked: {
            /** Format: date-time */
            expiresAt: string;
        };
        SignInRequestState: {
            /** @enum {string} */
            state: "pending" | "approved" | "denied" | "mismatch" | "expired" | "cancelled";
            user?: components["schemas"]["User"];
        };
        SignInApprovalRequest: {
            /** Format: uuid */
            id: string;
            device: string;
            ipAddress: string | null;
            /** Format: date-time */
            createdAt: string;
            /** Format: date-time */
            expiresAt: string;
            choices: number[];
            /** @enum {string} */
            state: "pending" | "approved" | "denied" | "mismatch" | "expired" | "cancelled";
            hasPasskey: boolean;
        };
        SignInApprovalNumber: {
            number: number;
        };
        SignInApprovalAssertion: {
            /** Format: uuid */
            challengeId: string;
            credential: {
                id: string;
                rawId: string;
                /** @enum {string} */
                type: "public-key";
                response: {
                    clientDataJSON: string;
                    attestationObject?: string;
                    authenticatorData?: string;
                    signature?: string;
                    transports?: string[];
                } & {
                    [key: string]: unknown;
                };
                clientExtensionResults: {
                    [key: string]: unknown;
                };
            } & {
                [key: string]: unknown;
            };
            number: number;
        };
        DeviceApprovalSetting: {
            enabled: boolean;
            thisDevice: boolean;
        };
        SignInRequestsSwitch: {
            accepts: boolean;
        };
        SignInProtection: {
            turnstile: boolean;
            you: {
                address: string | null;
                trusted: boolean;
            };
            blocks: components["schemas"]["SignInBlock"][];
            networks: components["schemas"]["TrustedNetwork"][];
            rules: {
                name: string;
                label: string;
                limit: string;
            }[];
            steps: number[];
            strictDivisor: number;
        };
        SignInBlock: {
            /** Format: uuid */
            id: string;
            /** @enum {string} */
            kind: "ip" | "account";
            subject: string;
            reason: string;
            reasonLabel: string;
            level: number;
            hits: number;
            /** Format: date-time */
            firstSeenAt: string;
            /** Format: date-time */
            lastSeenAt: string;
            /** Format: date-time */
            expiresAt: string;
            /** Format: date-time */
            clearedAt: string | null;
            suggestedNetwork: string | null;
        };
        TrustedNetwork: {
            /** Format: uuid */
            id: string;
            cidr: string;
            label: string;
            /** Format: date-time */
            createdAt: string;
        };
        NewTrustedNetwork: {
            cidr: string;
            label: string;
        };
        ServiceStatus: {
            /** Format: date-time */
            checkedAt: string;
            services: {
                key: string;
                label: string;
                /** @enum {string} */
                status: "operational" | "unavailable" | "disabled";
            }[];
        };
        SyncJob: {
            /** Format: uuid */
            id: string;
            /** @enum {string} */
            provider: "github";
            target: string;
            /** @enum {string} */
            status: "queued" | "running" | "succeeded" | "failed";
            /** Format: date-time */
            updatedAt: string;
            summary: string | null;
            errorCode: string | null;
        };
        SyncOverview: {
            intervalMinutes: number;
            sources: {
                /** @enum {string} */
                provider: "github";
                target: string | null;
                configured: boolean;
                /** @enum {string} */
                mode: "inventory" | "membership";
                /** Format: date-time */
                observedAt: string | null;
                /** Format: date-time */
                nextAttemptAt: string | null;
                snapshot: components["schemas"]["InventorySnapshot"];
            }[];
            jobs: components["schemas"]["SyncJob"][];
        };
        InventorySnapshot: {
            members: {
                id: string;
                login: string;
                /** Format: uri */
                profileUrl: string;
                teams: string[];
            }[];
            membership?: {
                invited: number;
                addedTeams: number;
                removed: number;
                reviews: number;
            };
        } | null;
        GithubPeople: {
            organization: string;
            /** @enum {string} */
            mode: "inventory" | "membership";
            /** Format: date-time */
            observedAt: string | null;
            people: {
                githubId: string;
                login: string;
                /** Format: uri */
                profileUrl: string;
                account: {
                    /** Format: uuid */
                    id: string;
                    displayName: string;
                    email: string;
                } | null;
                /** @enum {string} */
                status: "review" | "unfinished" | "expired" | "invited" | "waiting" | "leaving" | "member" | "unmanaged" | "inactive" | "outside" | "removed";
                teams: string[];
                /** Format: date-time */
                since: string | null;
                /** Format: date-time */
                expiresAt: string | null;
            }[];
        };
        SyncStarted: {
            /** Format: uuid */
            id: string;
        };
        CreateApplication: {
            slug: string;
            name: string;
            /** @default  */
            description: string;
            category: string;
            /** @enum {string} */
            type: "BOOKMARK" | "OIDC" | "SAML" | "FORWARD_AUTH";
            /** Format: uri */
            url: string;
            oidcClientId?: string;
            protocolSettings?: components["schemas"]["ApplicationSsoSettings"];
            /** @description SSO access roles; bookmarks do not protect their destination. */
            roles: (("member" | "admin") | string)[];
            /** @description Directory visibility only. Defaults to roles on creation for existing callers. */
            directoryRoles?: (("member" | "admin") | string)[];
        };
        ApplicationSsoSettings: components["schemas"]["OidcApplicationSettings"] | components["schemas"]["SamlApplicationSettings"];
        OidcApplicationSettings: {
            /**
             * @description discriminator enum property added by openapi-typescript
             * @enum {string}
             */
            type: "OIDC";
            redirectUris: string[];
            /** @default [] */
            postLogoutRedirectUris: string[];
            /** @enum {string} */
            authMethod: "client_secret_basic" | "client_secret_post" | "none";
            /** @default true */
            pkceRequired: boolean;
            /** @enum {string} */
            signingAlgorithm: "ES256" | "RS256";
            scopes: ("openid" | "profile" | "email" | "roles" | "offline_access")[];
        };
        SamlApplicationSettings: {
            /**
             * @description discriminator enum property added by openapi-typescript
             * @enum {string}
             */
            type: "SAML";
            spMetadata: string;
            /**
             * @default subject
             * @enum {string}
             */
            nameId: "subject" | "username" | "email";
            /** @default false */
            encrypted: boolean;
        };
        AdminApplication: components["schemas"]["Application"] & {
            /**
             * @description Owned by the NAS settings or an app route; edit it there.
             * @enum {string|null}
             */
            managedBy: "nas" | "app-route" | null;
            enabled: boolean;
            listed: boolean;
            /** @description Sign-in also needs an active NAS account; the NAS username is preferred_username. */
            requiresNasAccount: boolean;
            oidcClientId: string | null;
            /** @description SSO access roles. */
            roles: string[];
            /** @description Directory visibility roles; do not grant SSO access. */
            directoryRoles: string[];
            sortOrder: number;
            /** Format: uuid */
            iconId: string | null;
            iconPreset: components["schemas"]["IconPreset"];
            owner: components["schemas"]["AppOwner"];
            /** @description 我的應用: the signed-in person owns it, themselves or through a role they hold (administrators manage others without owning them). */
            mine: boolean;
            /**
             * @description category: under its category; member: no category, owned by a person or a team role (成員的應用); uncategorized: no category, managed by administrators (未分類). Lists show categories, then 成員的應用, then 未分類.
             * @enum {string}
             */
            section: "category" | "member" | "uncategorized";
            maintenance: components["schemas"]["ApplicationMaintenance"];
            links: components["schemas"]["ApplicationLink"][];
            /**
             * Format: uuid
             * @description A route's app: the OIDC/SAML app linked to the route (one catalog entry).
             */
            ssoApplicationId: string | null;
            /**
             * Format: uuid
             * @description A linked OIDC/SAML app: the route's app it belongs to; never listed on its own.
             */
            routeApplicationId: string | null;
            /** @description An OIDC/SAML app that may be attached to a route (not reserved or linked). */
            linkable: boolean;
            /** Format: date-time */
            updatedAt: string;
        };
        IconPreset: {
            /** @description Lucide export name. */
            icon: string;
            /** @description The tile's #RRGGBB background; the glyph colour derives from it. Null (links only): no background. */
            color: string | null;
            /** @description Without a background: the glyph's #RRGGBB, or null for the chip's text colour. */
            glyphColor: string | null;
        } | null;
        ApplicationLink: {
            /** Format: uuid */
            id: string;
            label: string;
            /** Format: uri */
            url: string;
            roles: string[];
            /**
             * Format: uuid
             * @description The link's icon (GET /api/v1/apps/{id}/links/{linkId}/icon).
             */
            iconId: string | null;
            iconPreset: components["schemas"]["IconPreset"];
            iconGlyph: components["schemas"]["IconGlyph"];
        };
        AppOwnerCandidates: {
            people: {
                /** Format: uuid */
                id: string;
                name: string;
                username: string;
            }[];
            roles: {
                /** Format: uuid */
                id: string;
                key: string;
                name: string;
                members: number;
            }[];
        };
        ApplicationCategories: {
            categories: string[];
        };
        UpdateApplication: {
            name?: string;
            description?: string;
            category?: string;
            /** Format: uri */
            url?: string;
            roles?: (("member" | "admin") | string)[];
            directoryRoles?: (("member" | "admin") | string)[];
            listed?: boolean;
            /** @description Administrators only, OIDC apps other than the NAS app. */
            requiresNasAccount?: boolean;
            sortOrder?: number;
            /** @description Maintenance notice only; null clears it. Does not change SSO access or enabled status. */
            maintenance?: {
                reason: string;
                /** Format: uri */
                alternativeUrl: string | null;
            } | null;
            /** @description Transfer management to a person or a role. Only administrators may clear the owner. */
            owner?: {
                /** Format: uuid */
                personId: string;
            } | {
                /** Format: uuid */
                roleId: string;
            } | null;
            /**
             * Format: uuid
             * @description Administrators only. Null makes the app administrator-managed.
             */
            ownerId?: string | null;
        };
        AppPosition: {
            /**
             * Format: uuid
             * @description The app it follows in its section; null puts it first.
             */
            after: string | null;
        };
        ApplicationLinkInput: {
            label: string;
            url: string;
            /** @description Who sees the link in 我的應用; empty means the same people who see the app. */
            roles: string[];
        };
        UpdateApplicationLink: {
            label?: string;
            url?: string;
            /** @description Who sees the link in 我的應用; empty means the same people who see the app. */
            roles?: string[];
        };
        ApplicationLinkOrder: {
            ids: string[];
        };
        ApplicationSso: {
            version: number;
            /** @enum {string} */
            source: "database" | "deployment" | "unconfigured";
            available: boolean;
            revoked: boolean;
            settings: components["schemas"]["OidcApplicationSettings"] | components["schemas"]["SamlApplicationSettings"] | null;
            issuer: string;
            discoveryUrl: string | null;
            jwksUrl: string | null;
            clientId: string | null;
            metadataUrl: string | null;
            entityId: string | null;
            ssoUrl: string | null;
            certificatePem: string | null;
            certificateFingerprint: string | null;
            certificateExpiresAt: string | null;
            metadataXml: string | null;
            hasSecret: boolean;
        };
        ApplicationSsoWrite: {
            version: number;
            settings: components["schemas"]["ApplicationSsoSettings"];
        };
        ApplicationSsoSecret: {
            secret: string;
        };
        NasOverview: {
            configured: boolean;
            automaticSync: boolean;
            /** Format: uri */
            dsmUrl: string | null;
            smbPath: string | null;
            clientId: string;
            app: {
                /** Format: uuid */
                id: string;
                enabled: boolean;
                clientId: string;
                roles: {
                    key: string;
                    label: string;
                }[];
            } | null;
            /** Format: date-time */
            appDeletedAt: string | null;
            ssoMissing: string[];
            groups: {
                /** @enum {string} */
                tier: "MEMBER" | "ADMIN";
                groups: string[];
                accounts: number;
            }[];
            connector: string | null;
            items: (components["schemas"]["NasAccount"] & {
                displayName: string;
                keywayUsername: string;
                /** @enum {string} */
                userStatus: "PENDING" | "ACTIVE" | "DISABLED";
            })[];
        };
        NasAccount: {
            /** Format: uuid */
            userId: string;
            linked: boolean;
            nasUid: number | null;
            username: string;
            /** @enum {string} */
            tier: "MEMBER" | "ADMIN";
            /** @enum {string} */
            status: "APPLYING" | "ACTIVE" | "DISABLED" | "ERROR";
            version: number;
            /** Format: date-time */
            passwordSetAt: string | null;
            errorCode: string | null;
        };
        NasStatus: {
            configured: boolean;
            /** Format: uri */
            dsmUrl: string | null;
            smbPath: string | null;
            account: components["schemas"]["NasAccount"] | null;
        };
        NasPasswordStrength: {
            score: number;
            entropy: number;
            acceptable: boolean;
        };
        NasPasswordChange: {
            version: number;
            password: string;
            vault?: {
                /** Format: uuid */
                challengeId: string;
                credential: {
                    id: string;
                    rawId: string;
                    /** @enum {string} */
                    type: "public-key";
                    response: {
                        clientDataJSON: string;
                        attestationObject?: string;
                        authenticatorData?: string;
                        signature?: string;
                        transports?: string[];
                    } & {
                        [key: string]: unknown;
                    };
                    clientExtensionResults: {
                        [key: string]: unknown;
                    };
                } & {
                    [key: string]: unknown;
                };
                sealed: components["schemas"]["NasPasswordSealed"];
            };
        };
        NasPasswordSealed: {
            ciphertext: string;
            iv: string;
            prfSalt: string;
            wrappedKey: string;
            wrapIv: string;
        };
        NasConnection: {
            /** @enum {string} */
            source: "env" | "database" | "none";
            configured: boolean;
            editable: boolean;
            origin: string | null;
            username: string | null;
            passwordSaved: boolean;
            trust: {
                /** @enum {string} */
                mode: "pinned" | "ca";
                sha256: string | null;
                subject: string | null;
                issuer: string | null;
                /** Format: date-time */
                validFrom: string | null;
                /** Format: date-time */
                validTo: string | null;
                serverName: string | null;
            } | null;
            automaticSync: boolean;
            /** Format: date-time */
            connectedAt: string | null;
            /** @enum {string|null} */
            problem: "oidc_storage_key_missing" | "nas_secret_unreadable" | null;
            /** Format: uri */
            dsmUrl: string | null;
            sso: {
                /** Format: uri */
                issuer: string | null;
                /** Format: uri */
                discoveryUrl: string | null;
                clientId: string;
                /** Format: uri */
                redirectUri: string | null;
                scopes: string;
                usernameClaim: string;
            };
            groups: {
                member: string;
                admin: string;
            };
            accountAdvice: string;
        };
        NasConnectionError: {
            /** @enum {string} */
            error: "unauthorized" | "forbidden" | "recent_login_required" | "rate_limited" | "nas_origin_invalid" | "nas_address_refused" | "nas_unavailable" | "nas_timeout" | "nas_invalid_response" | "nas_response_limit" | "nas_certificate_changed" | "nas_certificate_untrusted" | "nas_ca_invalid" | "nas_login_failed" | "nas_account_disabled_on_nas" | "nas_permission_denied" | "nas_two_factor_required" | "nas_ip_blocked" | "nas_password_expired" | "nas_not_administrator" | "nas_group_missing" | "nas_managed_by_environment" | "nas_not_connected" | "oidc_storage_key_missing" | "nas_secret_unreadable";
            help?: string;
        };
        NasCertificate: {
            origin: string;
            sha256: string;
            subject: string;
            issuer: string;
            /** Format: date-time */
            validFrom: string | null;
            /** Format: date-time */
            validTo: string | null;
            selfSigned: boolean;
        };
        NasProbeInput: {
            origin: string;
        };
        NasConnectionSave: {
            origin: string;
            username: string;
            password: string;
            trust: components["schemas"]["NasTrustInput"];
        };
        NasTrustInput: {
            /** @enum {string} */
            mode: "pinned";
            sha256: string;
        } | {
            /** @enum {string} */
            mode: "ca";
            caPem: string;
            /** @default synology */
            serverName: string;
        };
        NasSyncInput: {
            enabled: boolean;
        };
        NasVaultOptions: {
            /** Format: uuid */
            challengeId: string;
            options: {
                challenge: string;
            };
            salts: {
                credentialId: string;
                prfSalt: string;
            }[];
        };
        AccessTokenList: {
            routes: components["schemas"]["AccessTokenRoute"][];
            items: components["schemas"]["AccessToken"][];
        };
        NewAccessToken: {
            name: string;
            routeIds: string[];
            /** Format: date-time */
            expiresAt: string | null;
        };
        NewServiceToken: {
            name: string;
            routeIds: string[];
            /** Format: date-time */
            expiresAt: string | null;
            rateLimit: number | null;
            scopes?: ("GATEWAY" | "DIRECTORY")[];
            directoryRateLimit?: number | null;
        };
        AccessTokenLimit: {
            rateLimit: number | null;
        };
        ApiTokenList: {
            items: components["schemas"]["ApiToken"][];
            scopes: components["schemas"]["ApiScopeInfo"][];
            maxDays: number;
            defaultDays: number;
            maxActive: number;
        };
        ApiToken: {
            /** Format: uuid */
            id: string;
            name: string;
            prefix: string;
            scopes: ("profile:read" | "apps:read" | "apps:write" | "guests:write" | "notifications:read" | "notifications:write" | "announcements:read" | "announcements:write")[];
            owner: {
                /** Format: uuid */
                id: string;
                displayName: string;
                username: string;
            };
            /** Format: date-time */
            expiresAt: string;
            /** Format: date-time */
            lastUsedAt: string | null;
            lastUsedFrom: string | null;
            /** Format: date-time */
            rotatedAt: string | null;
            /** Format: date-time */
            previousValidUntil: string | null;
            /** Format: date-time */
            revokedAt: string | null;
            /** Format: date-time */
            createdAt: string;
        };
        ApiScopeInfo: {
            /** @enum {string} */
            scope: "profile:read" | "apps:read" | "apps:write" | "guests:write" | "notifications:read" | "notifications:write" | "announcements:read" | "announcements:write";
            label: string;
            detail: string;
        };
        CreatedApiToken: {
            token: string;
            item: components["schemas"]["ApiToken"];
        };
        NewApiToken: {
            name: string;
            scopes: ("profile:read" | "apps:read" | "apps:write" | "guests:write" | "notifications:read" | "notifications:write" | "announcements:read" | "announcements:write")[];
            expiresInDays: number;
        };
        RotateApiToken: {
            /** @default 1 */
            overlapHours: number;
        };
        AppDirectoryApp: {
            app: {
                /** Format: uuid */
                id: string;
                name: string;
                host: string;
            };
            members: boolean;
            audiences: {
                members: boolean;
                externals: boolean;
            };
            scopes: string[];
            token: {
                /** Format: uuid */
                id: string;
                /** Format: date-time */
                rotatedAt: string | null;
                /** Format: date-time */
                previousValidUntil: string | null;
            };
        };
        AppUser: {
            sub: string;
            /** @enum {string} */
            kind: "member" | "external";
            preferred_username?: string;
            email: string;
            name?: string;
            picture?: string;
            roles?: string[];
            /** @enum {string} */
            status: "active" | "disabled" | "restricted" | "revoked" | "expired";
            canOpen: boolean;
            audiences: ("members" | "externals")[];
            /** Format: date-time */
            accessExpiresAt?: string | null;
            /** Format: date-time */
            lastSeenAt: string | null;
            /** Format: date-time */
            updatedAt: string;
        };
        AppDirectoryLookupResult: {
            users: components["schemas"]["AppUser"][];
            notFound: string[];
        };
        AppDirectoryLookup: {
            subs?: string[];
            emails?: string[];
        };
        AppDirectoryUsers: {
            users: components["schemas"]["AppUser"][];
            nextCursor: string | null;
        };
        ApplicationIconSaved: {
            /** @enum {boolean} */
            ok: true;
            /** Format: uuid */
            iconId: string;
        };
        ApplicationIconPreset: {
            /** @description A Lucide icon by its export name, e.g. `HouseIcon`. */
            icon: string;
            /** @description The tile's background as #RRGGBB. The glyph colour is derived from it: a dark shade of the same hue on light colours, a light tint otherwise, at least 4.5:1. */
            color: string;
        };
        LinkIconPreset: {
            /** @description A Lucide icon by its export name, e.g. `HouseIcon`. */
            icon: string;
            /** @description The tile's background as #RRGGBB, or null for none: the glyph is then drawn on the link's chip. */
            color: string | null;
            /** @description Without a background only: the glyph's #RRGGBB colour. Null or absent follows the chip's text colour (light and dark). */
            glyphColor?: string | null;
        };
        SignInDestination: {
            name: string | null;
            icon: boolean;
        };
        NotificationLog: {
            items: {
                /** Format: uuid */
                id: string;
                topic: string;
                topicLabel: string;
                title: string;
                recipient: {
                    /** Format: uuid */
                    id: string;
                    username: string;
                    displayName: string;
                };
                /** Format: date-time */
                createdAt: string;
                channels: {
                    /** @enum {string} */
                    channel: "inbox" | "push";
                    /** @enum {string} */
                    result: "delivered" | "failed" | "skipped" | "pending";
                    reason: string | null;
                    /** Format: date-time */
                    at: string | null;
                }[];
            }[];
            /** Format: uuid */
            nextCursor: string | null;
            topics: {
                key: string;
                label: string;
            }[];
        };
        NotificationInbox: {
            items: components["schemas"]["Notification"][];
            /** Format: uuid */
            nextCursor: string | null;
            unread: number;
        };
        Notification: {
            /** Format: uuid */
            id: string;
            topic: string;
            /** @enum {string} */
            category: "account" | "security" | "membership" | "announcements" | "system";
            title: string;
            body: string;
            url: string;
            /** Format: date-time */
            createdAt: string;
            /** Format: date-time */
            readAt: string | null;
        };
        NotificationUnread: {
            unread: number;
        };
        NotificationReadCount: {
            read: number;
        };
        NotificationsRestored: {
            restored: number;
        };
        NotificationsArchived: {
            archived: number;
        };
        NotificationSettings: {
            categories: {
                /** @enum {string} */
                category: "account" | "security" | "membership" | "announcements" | "system";
                label: string;
                hint: string;
                required: ("inbox" | "push")[];
                unavailable: ("inbox" | "push")[];
                channels: {
                    inbox: boolean;
                    push: boolean;
                };
            }[];
            quietHours: components["schemas"]["QuietHours"];
            push: {
                publicKey: string | null;
            };
            devices: components["schemas"]["PushDevice"][];
        };
        QuietHours: {
            start: number;
            end: number;
            timeZone: string;
        } | null;
        PushDevice: {
            /** Format: uuid */
            id: string;
            endpoint: string;
            label: string;
            /** Format: date-time */
            createdAt: string;
            /** Format: date-time */
            lastSuccessAt: string | null;
            failing: boolean;
        };
        SaveNotificationSettings: {
            preferences?: {
                /** @enum {string} */
                category: "account" | "security" | "membership" | "announcements" | "system";
                /** @enum {string} */
                channel: "inbox" | "push";
                enabled: boolean;
            }[];
            quietHours?: components["schemas"]["QuietHours"];
        };
        PushSubscribed: {
            /** Format: uuid */
            id: string;
        };
        PushSubscribe: {
            /** Format: uri */
            endpoint: string;
            keys: {
                p256dh: string;
                auth: string;
            };
            label: string;
        };
        NotificationActResult: {
            ok: boolean;
            title?: string;
            url?: string;
            error?: string;
        };
        NotificationAct: {
            token: string;
            action: string;
        };
        AnnouncementList: {
            items: components["schemas"]["AnnouncementSummary"][];
            unread: number;
        };
        AnnouncementSummary: {
            /** Format: uuid */
            id: string;
            title: string;
            excerpt: string;
            /** @enum {string|null} */
            category: "UPDATE" | "FEATURE" | "NEW_APP" | "MAINTENANCE" | "REQUEST" | null;
            pinned: boolean;
            maintenance: {
                /** Format: date-time */
                start: string;
                /** Format: date-time */
                end: string;
            } | null;
            /** Format: date-time */
            expiresAt: string | null;
            /** Format: date-time */
            createdAt: string;
            /** Format: date-time */
            editedAt: string | null;
            author: {
                /** Format: uuid */
                id: string;
                username: string;
                displayName: string;
            } | null;
            mine: boolean;
            read: boolean;
        };
        AnnouncementUnread: {
            unread: number;
        };
        AnnouncementOptions: {
            roles: {
                /** Format: uuid */
                id: string;
                key: string;
                name: string;
                members: number;
            }[];
            people: {
                /** Format: uuid */
                id: string;
                username: string;
                displayName: string;
            }[];
            poster: {
                canPost: boolean;
                emailConfigured?: boolean;
                canPin: boolean;
                canAddressAll: boolean;
                hourlyLimit: number | null;
                dailyLimit: number;
            };
        };
        AnnouncementReach: {
            recipients: number;
            pushOff: number;
            emailRecipients?: number;
        };
        AnnouncementAudience: {
            all: boolean;
            roleIds: string[];
            userIds: string[];
        };
        AnnouncementCreated: {
            /** Format: uuid */
            id: string;
            recipients: number;
        };
        AnnouncementRateLimited: {
            /** @enum {string} */
            error: "rate_limited";
            /** @enum {string} */
            scope: "hour" | "day" | "site";
            limit: number;
            /** Format: date-time */
            retryAt: string;
        };
        CreateAnnouncement: {
            title: string;
            body: string;
            /**
             * @default null
             * @enum {string|null}
             */
            category: "UPDATE" | "FEATURE" | "NEW_APP" | "MAINTENANCE" | "REQUEST" | null;
            /** @default false */
            pinned: boolean;
            /** @default null */
            maintenance: {
                /** Format: date-time */
                start: string;
                /** Format: date-time */
                end: string;
            } | null;
            /**
             * Format: date-time
             * @default null
             */
            expiresAt: string | null;
            audience: components["schemas"]["AnnouncementAudience"];
            /** @default true */
            push: boolean;
            forceEmail?: boolean;
        };
        Announcement: components["schemas"]["AnnouncementSummary"] & {
            body: string;
            expired: boolean;
            audience: {
                all: boolean;
                roles: {
                    /** Format: uuid */
                    id: string;
                    name: string;
                }[];
                people: {
                    /** Format: uuid */
                    id: string;
                    username: string;
                    displayName: string;
                }[];
            };
            delivery: {
                push: boolean;
                recipients: number;
                forceEmail?: boolean;
                email?: {
                    pending: number;
                    sent: number;
                    failed: number;
                    skipped: number;
                    unknown: number;
                };
            };
            can: {
                edit: boolean;
                delete: boolean;
            };
        };
        UpdateAnnouncement: {
            title?: string;
            body?: string;
            /** @enum {string|null} */
            category?: "UPDATE" | "FEATURE" | "NEW_APP" | "MAINTENANCE" | "REQUEST" | null;
            pinned?: boolean;
            maintenance?: {
                /** Format: date-time */
                start: string;
                /** Format: date-time */
                end: string;
            } | null;
            /** Format: date-time */
            expiresAt?: string | null;
        };
        AnnouncementDeletion: {
            recipients: number;
            reads: number;
            notifications: number;
            unread: number;
            pendingDeliveries: number;
        };
        AnnouncementsMarked: {
            marked: number;
        };
    };
    responses: never;
    parameters: never;
    requestBodies: never;
    headers: never;
    pathItems: never;
}
export type $defs = Record<string, never>;
export type operations = Record<string, never>;
