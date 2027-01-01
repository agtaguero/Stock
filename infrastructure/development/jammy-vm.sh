#!/usr/bin/env bash
# Run on disposable hosted runners only. Keep the guest independent of the host filesystem.
set -euo pipefail
[[ ${GITHUB_ACTIONS:-} == true && ${RUNNER_ENVIRONMENT:-} == github-hosted ]]
cd "$(dirname "$0")/../.."
guest=stock-jammy
case ${1:-} in
  stop)
    sudo lxc delete "$guest" --force
    exit ;;
  start) ;;
  *) echo "Expected start or stop" >&2; exit 2 ;;
esac
test -c /dev/kvm
sudo lxc launch ubuntu:22.04 "$guest" --vm -c limits.cpu=2 -c limits.memory=5GiB
trap 'sudo lxc delete "$guest" --force || true' ERR
for i in {1..60}; do
  if sudo lxc exec "$guest" -- true 2>/dev/null; then break; fi
  sleep 3
done
sudo lxc exec "$guest" -- timeout 180 cloud-init status --wait
sudo lxc exec "$guest" -- bash -ec '
  source /etc/os-release
  echo "$PRETTY_NAME, $(uname -r), $(getconf GNU_LIBC_VERSION)"
  systemd-detect-virt --vm
  [[ $ID == ubuntu && $VERSION_ID == 22.04 && $(dpkg --print-architecture) == amd64 ]]
  test "$(getconf GNU_LIBC_VERSION)" = "glibc 2.35"
  install -d -o ubuntu -g ubuntu /home/ubuntu/stock
'
# No repository credentials, host home directory or writable host mounts in the VM.
bundle="$RUNNER_TEMP/jammy-tests.tar"
# Keep explicit allowlisted inputs. Do not copy all of docs/ into the VM.
templates=(
  docs/evidence/p19/five-minute-template.csv
  docs/evidence/p2/cloud-trial.csv
  docs/evidence/p2/cohort-plans.csv
  docs/evidence/p2/cohort-prints.csv
  docs/evidence/p2/cohort-views.csv
  docs/evidence/p2/cohort-actions.csv
  docs/evidence/p2/joint-peer.csv
  docs/evidence/p2/tied-sample.csv
)
for template in "${templates[@]}"; do
  [[ -s $template && -f $template && ! -L $template ]]
done
tar -cf "$bundle" node_modules packages tests release package.json tsconfig.json playwright.config.ts \
  infrastructure/development infrastructure/packaging/verify_server.py docs/evidence/p*/examples "${templates[@]}"
sudo lxc file push "$(readlink -e "$(command -v node)")" "$guest/usr/local/bin/node" --mode=0755
sudo lxc file push "$bundle" "$guest/tmp/jammy-tests.tar" --mode=0644
sudo lxc exec "$guest" -- sudo -H -u ubuntu tar -C /home/ubuntu/stock -xf /tmp/jammy-tests.tar
# Fail before installing if the guest would exercise a missing or different CSV schema.
for template in "${templates[@]}"; do
  sudo lxc exec "$guest" -- sudo -H -u ubuntu cat "/home/ubuntu/stock/$template" | cmp - "$template"
  echo "Verified installed test input $template"
done
