import java.io.BufferedReader;
import java.io.FileInputStream;
import java.io.InputStreamReader;
import java.nio.file.Files;
import java.nio.file.Path;
import java.security.KeyStore;
import java.security.PrivateKey;
import java.security.Signature;

/** Signs a checksum list with the release key: java SignSums.java keystore alias file, writing file.sig. */
public class SignSums {
  public static void main(String[] args) throws Exception {
    char[] pass = System.console() != null
        ? System.console().readPassword("Keystore password: ")
        : new BufferedReader(new InputStreamReader(System.in)).readLine().toCharArray();
    KeyStore store = KeyStore.getInstance("PKCS12");
    try (FileInputStream in = new FileInputStream(args[0])) { store.load(in, pass); }
    Signature signer = Signature.getInstance("SHA256withRSA");
    signer.initSign((PrivateKey) store.getKey(args[1], pass));
    signer.update(Files.readAllBytes(Path.of(args[2])));
    Files.write(Path.of(args[2] + ".sig"), signer.sign());
  }
}
