package reviewdesk;

import com.intellij.credentialStore.CredentialAttributes;

/** In Java, because Kotlin compiles this call to a constructor that newer IDEs have deprecated. */
final class PasswordKey {
    private PasswordKey() {}

    static CredentialAttributes of(String serviceName) {
        return new CredentialAttributes(serviceName);
    }
}
