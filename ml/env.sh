# Source this file for interactive ML work:
#   source ml/env.sh

if [ -n "${BASH_VERSION:-}" ]; then
  _ml_env_src="${BASH_SOURCE[0]}"
elif [ -n "${ZSH_VERSION:-}" ]; then
  _ml_env_src="${(%):-%N}"
else
  _ml_env_src="$0"
fi

_ml_dir="$(cd "$(dirname "$_ml_env_src")" && pwd)"

if [ -f "$_ml_dir/.venv/bin/activate" ]; then
  # shellcheck disable=SC1091
  . "$_ml_dir/.venv/bin/activate"
else
  echo "ml/.venv not found; run 'uv sync' inside $_ml_dir first." >&2
fi

export MAVTT_DATA_DIR="${MAVTT_DATA_DIR:-$_ml_dir/data}"
export MAVTT_OUT_DIR="${MAVTT_OUT_DIR:-$_ml_dir/out}"

if [ -f "$_ml_dir/.env" ]; then
  set -a
  # shellcheck disable=SC1091
  . "$_ml_dir/.env"
  set +a
fi

unset _ml_env_src _ml_dir
