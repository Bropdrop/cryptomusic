"""Optional read-only Base Sepolia checks. No wallet, transfer or signing functionality."""
import datetime as dt
import json
import urllib.request

RPC = "https://sepolia.base.org"
TOKEN = "0x036CbD53842c5426634e7929541eC2318f3dCF7e"


def run():
    probes = [
        ("eth_chainId", []),
        ("eth_getCode", [TOKEN, "latest"]),
        ("eth_call", [{"to": TOKEN, "data": "0x313ce567"}, "latest"]),
        ("eth_getBlockByNumber", ["latest", False]),
        ("eth_getBlockByNumber", ["finalized", False]),
    ]
    result = {
        "scope": "Public RPC availability only. No transaction, replay, device or settlement evidence.",
        "started_utc": dt.datetime.now(dt.timezone.utc).isoformat(),
        "rpc": RPC, "contract": TOKEN, "queries": [p[0] for p in probes],
        "status": "unavailable",
    }
    answers = []
    try:
        for index, (method, params) in enumerate(probes, 1):
            data = json.dumps(dict(jsonrpc="2.0", id=index, method=method, params=params)).encode()
            req = urllib.request.Request(RPC, data, {"Content-Type": "application/json", "User-Agent": "Cryptomusic-Field-Preflight/0.1.1"})
            with urllib.request.urlopen(req, timeout=12) as response:
                body = json.load(response)
            if body.get("id") != index or "error" in body:
                return result
            answers.append(body["result"])
        chain, code, decimals, head, final = answers
        result.update(chain_id=int(chain, 16), code_present=int(code, 16) > 0,
                      decimals=int(decimals, 16), head=int(head["number"], 16),
                      finalized_height=int(final["number"], 16))
        expected = (result["chain_id"] == 84532 and result["code_present"] and
                    result["decimals"] == 6 and 0 < result["finalized_height"] <= result["head"])
        result["status"] = "readable" if expected else "unexpected_response"
    except (OSError, KeyError, ValueError, AttributeError, TypeError):
        pass
    return result


if __name__ == "__main__":
    observation = run()
    print(json.dumps(observation, indent=2))
    raise SystemExit(0 if observation["status"] == "readable" else 2)
