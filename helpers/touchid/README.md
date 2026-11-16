# vaultic Touch ID approval helper

A tiny Swift binary that requires Touch ID approval. It is invoked with one argument (the reason string); exit `0` means `approved` and every other exit code means `denied` (fail-safe). Both the broker's `TouchIdApprover` (for `vault_reveal_request`) and the PreToolUse hook (for the `#vaultic:allow` override) run it.

Both trust only `/usr/local/libexec/vaultic/vaultic-auth-helper`, a fixed path whose file and every ancestor directory must be owned by root, must not be symlinks and must not be group/world-writable. A copy in the user's home directory (such as the old `~/.config/vaultic/vaultic-auth-helper`) is no longer used: an agent running as the user can plant a fake helper there that always exits `0`, and the hook's protected-path check is string-based, so an obfuscated path can slip past it. Until the helper is installed at the root-owned path, every Touch ID reveal and every override is denied.

Build it with `bash build.sh` (or let `install.sh` build it), then install it yourself:

```sh
sudo install -d -o root -g wheel -m 755 /usr/local/libexec/vaultic
sudo install -o root -g wheel -m 755 helpers/touchid/vaultic-auth-helper /usr/local/libexec/vaultic/
```

`install.sh` never runs `sudo`; it only prints these two commands. The old `~/.config/vaultic/vaultic-auth-helper` can be deleted. The compiled binary is gitignored — only the source and `build.sh` are committed.
