"""Tiny server-side till adapter. The caller supplies and journals the order key."""
import argparse
from getpass import getpass
import http.client
import json
import os
from urllib.parse import urlsplit


OUTCOMES = {"success", "already_used", "expired", "not_eligible", "unavailable"}


class Till:
    """Only the merchant's trusted backend should hold the operator token."""

    def __init__(self, origin, token, timeout=5):
        url = urlsplit(origin)
        if (url.path not in ("", "/") or url.query or url.fragment or url.username is not None
                or not url.hostname or not token):
            raise ValueError("An API origin and merchant token are required")
        if url.scheme == "https":
            self.transport = http.client.HTTPSConnection
        elif url.scheme == "http" and url.hostname in {"localhost", "127.0.0.1", "::1"}:
            self.transport = http.client.HTTPConnection
        else:
            raise ValueError("Use HTTPS. Plain HTTP is limited to local development")
        self.host, self.port = url.hostname, url.port
        self.token, self.timeout = token, timeout

    def validate(self, code, location):
        """Preview only. The customer still needs an eligible purchase and redemption."""
        return self._post("validate", {"code": code, "location": location})

    def redeem(self, code, location, coffee, key):
        """Use the exact same body and order key for every retry of this purchase."""
        return self._post("redeem", {"code": code, "location": location,
                                     "coffee": coffee, "key": key})

    def _post(self, operation, fields):
        connection = self.transport(self.host, self.port, timeout=self.timeout)
        unknown = {"outcome": "temporary_error", "pending": operation == "redeem"}
        try:
            connection.request("POST", "/api/" + operation, json.dumps(fields), {
                "Authorization": "Bearer " + self.token,
                "Content-Type": "application/json",
            })
            response = connection.getresponse()
            if response.status not in (200, 400, 401, 403, 404, 409, 422):
                return unknown
            body = json.loads(response.read())
            if not isinstance(body, dict) or body.get("outcome") not in OUTCOMES:
                return unknown
            result = {"outcome": body["outcome"], "pending": False}
            if result["outcome"] == "success":
                coupon = body.get("coupon")
                if (response.status != 200 or not isinstance(coupon, dict)
                        or coupon.get("code") != fields["code"]
                        or (operation == "redeem" and coupon.get("status") != "redeemed")):
                    return unknown
                result.update(face_cents=coupon["face_cents"], redeemed_at=coupon["redeemed_at"])
            elif "reason" in body:
                result["reason"] = body["reason"]
            return result
        except (OSError, http.client.HTTPException, ValueError, TypeError, KeyError):
            return unknown
        finally:
            connection.close()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("origin", help="service origin including https://")
    parser.add_argument("location", choices=("Harbour", "Market"))
    parser.add_argument("--order", help="stable unique order key, 8 to 96 characters. Omit to preview")
    parser.add_argument("--coffee", action="store_true", help="attest that the order qualifies")
    args = parser.parse_args()
    token = os.getenv("CM_MERCHANT_TOKEN") or getpass("Merchant token: ")
    code = "".join(getpass("Coupon code: ").upper().replace("-", "").split())
    till = Till(args.origin, token)
    if args.order:
        result = till.redeem(code, args.location, args.coffee, args.order)
    else:
        result = till.validate(code, args.location)
    print(json.dumps({"operation": "redeem" if args.order else "validate", **result}))
    if result["pending"]:
        print("Reconcile this order with the same key before granting a discount.")
    return 3 if result["outcome"] == "temporary_error" else 0 if result["outcome"] == "success" else 2


if __name__ == "__main__":
    raise SystemExit(main())
