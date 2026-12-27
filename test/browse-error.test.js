import {test} from "node:test";
import assert from "node:assert/strict";
import {browseErrorMessage} from "../src/modules/browse-error.js";

test("browse errors provide useful guidance without exposing protocol details", () => {
    assert.equal(browseErrorMessage(new Error("HEOS browse/browse failed: eid=12&text=System error&syserrno=-1061")), "The receiver reported an error: System error. Please try again.");
    assert.equal(browseErrorMessage(new Error("HEOS browse/browse failed: eid=12&text=Rock%20%26%20Roll")), "The receiver reported an error: Rock & Roll. Please try again.");
    assert.equal(browseErrorMessage(new Error("HEOS browse/browse failed: eid=12")), "The receiver reported an error. Please try again.");
    assert.equal(browseErrorMessage(new Error("HEOS timeout: browse/browse")), "The receiver took too long to respond. Please try again.");
    assert.equal(browseErrorMessage(Object.assign(new Error("connect ECONNREFUSED 192.168.1.1:1255"), {code: "ECONNREFUSED"})), "Could not connect to the receiver. Check that it is on and connected to the network.");
    assert.equal(browseErrorMessage(new Error("Choose a receiver first")), "Choose a receiver first.");
    assert.equal(browseErrorMessage(new Error("Receiver not found; refresh the receiver list")), "Receiver not found. Refresh the receiver list and try again.");
    assert.equal(browseErrorMessage(new Error("HEOS returned a repeated page; unable to load the complete list")), "The receiver returned an incomplete list. Please try again.");
    assert.equal(browseErrorMessage(new Error("unexpected internal details")), "Could not load music. Please try again.");
});
