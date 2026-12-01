// SSH_ASKPASS helper: ssh runs this to get the password, which lib/linuxdeploy.js
// passes in the environment (never in a file or on a command line).
process.stdout.write((process.env.MF_SSH_PASS || "") + "\n");
