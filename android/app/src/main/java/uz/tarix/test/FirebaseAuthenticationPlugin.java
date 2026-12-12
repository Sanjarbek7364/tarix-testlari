package uz.tarix.test;

import android.content.MutableContextWrapper;
import android.os.CancellationSignal;
import androidx.core.content.ContextCompat;
import androidx.credentials.ClearCredentialStateRequest;
import androidx.credentials.Credential;
import androidx.credentials.CredentialManager;
import androidx.credentials.CredentialManagerCallback;
import androidx.credentials.CustomCredential;
import androidx.credentials.GetCredentialRequest;
import androidx.credentials.GetCredentialResponse;
import androidx.credentials.exceptions.ClearCredentialException;
import androidx.credentials.exceptions.GetCredentialCancellationException;
import androidx.credentials.exceptions.GetCredentialException;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.google.android.libraries.identity.googleid.GetSignInWithGoogleOption;
import com.google.android.libraries.identity.googleid.GoogleIdTokenCredential;
import com.google.firebase.FirebaseApp;
import com.google.firebase.FirebaseOptions;
import com.google.firebase.auth.FirebaseAuth;
import com.google.firebase.auth.FirebaseAuthException;
import com.google.firebase.auth.FirebaseUser;
import com.google.firebase.auth.GetTokenResult;
import com.google.firebase.auth.GoogleAuthProvider;
import java.util.Objects;
import java.util.concurrent.Executor;
import org.json.JSONObject;

/** Native SDK owns all credentials. No Firebase initialization happens in load(). */
@CapacitorPlugin(name = "FirebaseAuthentication")
public class FirebaseAuthenticationPlugin extends Plugin {
    private FirebaseAuth auth;
    private CredentialManager credentialManager;
    private FirebaseAuth.AuthStateListener authListener;
    private String observedUid;
    private long sessionRevision;
    private boolean destroyed;
    private SignInOperation pendingSignIn;

    private static final class SignInOperation {
        final PluginCall call;
        final CancellationSignal cancellation = new CancellationSignal();
        boolean exchanging;
        boolean cancelled;
        boolean settled;

        SignInOperation(PluginCall call) {
            this.call = call;
        }
    }

    private Executor mainExecutor() {
        return ContextCompat.getMainExecutor(getContext());
    }

    private String resource(String name) {
        int id = getContext().getResources().getIdentifier(name, "string", getContext().getPackageName());
        return id == 0 ? "" : getContext().getString(id).trim();
    }

    private boolean configured() {
        return !resource("google_app_id").isEmpty()
            && !resource("google_api_key").isEmpty()
            && !resource("project_id").isEmpty()
            && !resource("default_web_client_id").isEmpty();
    }

    @PluginMethod
    public void getConfiguration(PluginCall call) {
        JSObject result = new JSObject();
        result.put("configured", configured());
        result.put("projectId", resource("project_id"));
        result.put("packageName", getContext().getPackageName());
        call.resolve(result);
    }

    private FirebaseAuth requireAuth(PluginCall call) {
        if (destroyed) {
            reject(call, "auth/cancelled");
            return null;
        }
        if (!configured()) {
            reject(call, "auth/setup-required");
            return null;
        }
        if (auth != null) return auth;
        try {
            FirebaseApp app;
            try {
                app = FirebaseApp.getInstance();
            } catch (IllegalStateException absent) {
                FirebaseOptions options = FirebaseOptions.fromResource(getContext());
                if (options == null) throw absent;
                app = FirebaseApp.initializeApp(getContext(), options);
            }
            if (!resource("project_id").equals(app.getOptions().getProjectId())) {
                reject(call, "auth/setup-required");
                return null;
            }
            auth = FirebaseAuth.getInstance(app);
            observedUid = uid(auth.getCurrentUser());
            authListener = source -> {
                // A Firebase exchange cannot be cancelled. If the user already
                // signed out, discard any late successful exchange immediately.
                if (pendingSignIn != null && pendingSignIn.cancelled && source.getCurrentUser() != null) {
                    source.signOut();
                    return;
                }
                String nextUid = uid(source.getCurrentUser());
                if (!Objects.equals(observedUid, nextUid)) {
                    observedUid = nextUid;
                    sessionRevision++;
                }
                if (!destroyed) notifyListeners("authStateChange", userResult(source.getCurrentUser()));
            };
            auth.addAuthStateListener(authListener);
            return auth;
        } catch (RuntimeException error) {
            reject(call, "auth/setup-required");
            return null;
        }
    }

    private CredentialManager credentials() {
        if (credentialManager == null) credentialManager = CredentialManager.create(getContext());
        return credentialManager;
    }

    private static String uid(FirebaseUser user) {
        return user == null ? null : user.getUid();
    }

    private static JSObject userResult(FirebaseUser user) {
        JSObject result = new JSObject();
        if (user == null) return result.put("user", JSONObject.NULL);
        JSObject details = new JSObject();
        details.put("uid", user.getUid());
        details.put("email", user.getEmail() == null ? "" : user.getEmail());
        details.put("emailVerified", user.isEmailVerified());
        details.put("displayName", user.getDisplayName() == null ? "" : user.getDisplayName());
        details.put("photoUrl", user.getPhotoUrl() == null ? "" : user.getPhotoUrl().toString());
        return result.put("user", details);
    }

    private static void reject(PluginCall call, String code) {
        // Do not expose raw SDK exceptions, credentials, or tokens to logs/UI.
        call.reject("Google authentication could not complete.", code);
    }

    private static String authError(Exception error) {
        if (error instanceof FirebaseAuthException) {
            String code = ((FirebaseAuthException) error).getErrorCode();
            if ("ERROR_OPERATION_NOT_ALLOWED".equals(code) || "ERROR_INVALID_API_KEY".equals(code)
                || "ERROR_APP_NOT_AUTHORIZED".equals(code)) return "auth/setup-required";
        }
        return "auth/failed";
    }

    @PluginMethod
    public void getCurrentUser(PluginCall call) {
        mainExecutor().execute(() -> {
            FirebaseAuth instance = requireAuth(call);
            if (instance != null) call.resolve(userResult(instance.getCurrentUser()));
        });
    }

    @PluginMethod
    public void getIdToken(PluginCall call) {
        readToken(call, false);
    }

    @PluginMethod
    public void getIdTokenResult(PluginCall call) {
        readToken(call, true);
    }

    private void readToken(PluginCall call, boolean includeClaims) {
        mainExecutor().execute(() -> {
            FirebaseAuth instance = requireAuth(call);
            if (instance == null) return;
            FirebaseUser user = instance.getCurrentUser();
            if (user == null) {
                reject(call, "auth/sign-in-required");
                return;
            }
            long revision = sessionRevision;
            user.getIdToken(Boolean.TRUE.equals(call.getBoolean("forceRefresh", false)))
                .addOnCompleteListener(mainExecutor(), task -> {
                    if (destroyed || revision != sessionRevision
                        || !Objects.equals(user.getUid(), uid(instance.getCurrentUser()))) {
                        reject(call, "auth/session-changed");
                    } else if (!task.isSuccessful() || task.getResult() == null) {
                        reject(call, authError(task.getException()));
                    } else {
                        GetTokenResult token = task.getResult();
                        JSObject result = new JSObject();
                        if (includeClaims) {
                            result.put("claims", new JSONObject(token.getClaims()));
                            result.put("expirationTime", token.getExpirationTimestamp() * 1000L);
                            result.put("signInProvider", token.getSignInProvider());
                        } else {
                            result.put("token", token.getToken());
                        }
                        call.resolve(result);
                    }
                });
        });
    }

    @PluginMethod
    public void signInWithGoogle(PluginCall call) {
        mainExecutor().execute(() -> {
            FirebaseAuth instance = requireAuth(call);
            if (instance == null) return;
            if (pendingSignIn != null) {
                reject(call, "auth/in-progress");
                return;
            }
            if (getActivity() == null || getActivity().isFinishing()) {
                reject(call, "auth/cancelled");
                return;
            }
            SignInOperation operation = new SignInOperation(call);
            pendingSignIn = operation;
            try {
                GetSignInWithGoogleOption option = new GetSignInWithGoogleOption.Builder(
                    resource("default_web_client_id")
                ).build();
                GetCredentialRequest request = new GetCredentialRequest.Builder().addCredentialOption(option).build();
                credentials().getCredentialAsync(
                    new MutableContextWrapper(getActivity()), request, operation.cancellation, mainExecutor(),
                    new CredentialManagerCallback<GetCredentialResponse, GetCredentialException>() {
                        @Override
                        public void onResult(GetCredentialResponse response) {
                            exchangeGoogleCredential(operation, instance, response.getCredential());
                        }

                        @Override
                        public void onError(GetCredentialException error) {
                            finishSignIn(operation, error instanceof GetCredentialCancellationException
                                ? "auth/cancelled" : "auth/failed", null);
                        }
                    }
                );
            } catch (RuntimeException error) {
                finishSignIn(operation, "auth/setup-required", null);
            }
        });
    }

    private void exchangeGoogleCredential(SignInOperation operation, FirebaseAuth instance, Credential credential) {
        if (operation.cancelled || pendingSignIn != operation || destroyed) return;
        if (!(credential instanceof CustomCredential)
            || !GoogleIdTokenCredential.TYPE_GOOGLE_ID_TOKEN_CREDENTIAL.equals(credential.getType())) {
            finishSignIn(operation, "auth/unverified", null);
            return;
        }
        try {
            GoogleIdTokenCredential google = GoogleIdTokenCredential.createFrom(credential.getData());
            operation.exchanging = true;
            instance.signInWithCredential(GoogleAuthProvider.getCredential(google.getIdToken(), null))
                .addOnCompleteListener(mainExecutor(), task -> {
                    if (operation.cancelled || destroyed) {
                        instance.signOut();
                        finishSignIn(operation, "auth/cancelled", null);
                    } else if (!task.isSuccessful()) {
                        finishSignIn(operation, authError(task.getException()), null);
                    } else {
                        FirebaseUser user = instance.getCurrentUser();
                        if (user == null) finishSignIn(operation, "auth/sign-in-required", null);
                        else finishSignIn(operation, null, user);
                    }
                });
        } catch (Exception error) {
            finishSignIn(operation, "auth/unverified", null);
        }
    }

    private void finishSignIn(SignInOperation operation, String code, FirebaseUser user) {
        if (pendingSignIn == operation) pendingSignIn = null;
        if (operation.settled) return;
        operation.settled = true;
        if (code == null) operation.call.resolve(userResult(user));
        else reject(operation.call, code);
    }

    private void cancelSignIn() {
        SignInOperation operation = pendingSignIn;
        if (operation == null) return;
        operation.cancelled = true;
        if (!operation.settled) {
            operation.settled = true;
            reject(operation.call, "auth/cancelled");
        }
        operation.cancellation.cancel();
        // Keep an in-flight Firebase exchange exclusive until its callback has
        // discarded the result, so it cannot overwrite a later account's login.
        if (!operation.exchanging) pendingSignIn = null;
    }

    @PluginMethod
    public void signOut(PluginCall call) {
        mainExecutor().execute(() -> {
            sessionRevision++;
            cancelSignIn();
            if (auth != null) auth.signOut();
            else if (configured()) {
                FirebaseAuth instance = requireAuth(call);
                if (instance == null) return;
                instance.signOut();
            }
            if (!destroyed) notifyListeners("authStateChange", userResult(null));
            // Signing out locally succeeds even if a device's credential
            // provider cannot clear its account-picker hint.
            try {
                credentials().clearCredentialStateAsync(
                    new ClearCredentialStateRequest(), null, mainExecutor(),
                    new CredentialManagerCallback<Void, ClearCredentialException>() {
                        @Override
                        public void onResult(Void ignored) { call.resolve(); }

                        @Override
                        public void onError(ClearCredentialException error) { call.resolve(); }
                    }
                );
            } catch (RuntimeException error) {
                call.resolve();
            }
        });
    }

    @Override
    protected void handleOnDestroy() {
        destroyed = true;
        sessionRevision++;
        cancelSignIn();
        if (auth != null && authListener != null) auth.removeAuthStateListener(authListener);
        super.handleOnDestroy();
    }
}
