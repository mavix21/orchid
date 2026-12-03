pragma solidity 0.8.30;

import {OrchidYieldAccount} from "../src/OrchidYieldAccount.sol";

struct SignedDelegation {
    uint8 v;
    bytes32 r;
    bytes32 s;
    uint64 nonce;
    address implementation;
}

interface Vm {
    function addr(uint256 privateKey) external pure returns (address);
    function sign(uint256 privateKey, bytes32 digest) external pure returns (uint8 v, bytes32 r, bytes32 s);
    function signAndAttachDelegation(address implementation, uint256 privateKey)
        external
        returns (SignedDelegation memory);
    function prank(address sender) external;
    function chainId(uint256 newChainId) external;
    function warp(uint256 timestamp) external;
    function expectRevert(bytes4 selector) external;
    function expectEmit() external;
}

contract OrchidYieldAccountTest {
    Vm private constant vm = Vm(address(uint160(uint256(keccak256("hevm cheat code")))));

    uint256 private constant CHAIN = 84_532;
    uint256 private constant OWNER_KEY = 0xA11CE;
    uint256 private constant STRANGER_KEY = 0xB0B;
    address private constant SPONSOR = address(0x5905);
    string private constant EXIT = "GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5";
    uint256 private constant DEADLINE = 1_000;

    OrchidYieldAccount private implementation;
    address private owner;

    event Activated(string stellarExit);

    function setUp() public {
        vm.chainId(CHAIN);
        vm.warp(100);
        implementation = new OrchidYieldAccount(CHAIN, address(0xC0), address(0xC1), address(0xC2), address(0xC3));
        owner = vm.addr(OWNER_KEY);
    }

    function testSponsorSubmitsTheOwnersActivation() public {
        bytes memory signature = _activation(OWNER_KEY, CHAIN, owner, address(implementation), EXIT, 0, DEADLINE);
        vm.signAndAttachDelegation(address(implementation), OWNER_KEY);
        vm.expectEmit();
        emit Activated(EXIT);
        vm.prank(SPONSOR);
        OrchidYieldAccount(payable(owner)).activate(EXIT, DEADLINE, signature);

        _expect(keccak256(bytes(OrchidYieldAccount(payable(owner)).stellarExit())) == keccak256(bytes(EXIT)));
        _expect(OrchidYieldAccount(payable(owner)).nonce() == 1);
        _expect(OrchidYieldAccount(payable(owner)).vault() == address(0xC1));
    }

    function testRejectsActivationSignedByAnotherKey() public {
        _delegate();
        bytes memory signature = _activation(STRANGER_KEY, CHAIN, owner, address(implementation), EXIT, 0, DEADLINE);
        vm.expectRevert(OrchidYieldAccount.Unauthorized.selector);
        OrchidYieldAccount(payable(owner)).activate(EXIT, DEADLINE, signature);
    }

    function testRejectsActivationSignedForAnotherAccount() public {
        _delegate();
        address other = vm.addr(STRANGER_KEY);
        bytes memory signature = _activation(OWNER_KEY, CHAIN, other, address(implementation), EXIT, 0, DEADLINE);
        vm.expectRevert(OrchidYieldAccount.Unauthorized.selector);
        OrchidYieldAccount(payable(owner)).activate(EXIT, DEADLINE, signature);
    }

    function testRejectsActivationSignedForAnotherImplementation() public {
        _delegate();
        bytes memory signature = _activation(OWNER_KEY, CHAIN, owner, address(0xBAD), EXIT, 0, DEADLINE);
        vm.expectRevert(OrchidYieldAccount.Unauthorized.selector);
        OrchidYieldAccount(payable(owner)).activate(EXIT, DEADLINE, signature);
    }

    function testRejectsActivationSignedForAnotherChain() public {
        _delegate();
        bytes memory signature = _activation(OWNER_KEY, 8453, owner, address(implementation), EXIT, 0, DEADLINE);
        vm.expectRevert(OrchidYieldAccount.Unauthorized.selector);
        OrchidYieldAccount(payable(owner)).activate(EXIT, DEADLINE, signature);
    }

    function testRejectsActivationOnAChainOutsideTheRoute() public {
        _delegate();
        vm.chainId(8453);
        bytes memory signature = _activation(OWNER_KEY, 8453, owner, address(implementation), EXIT, 0, DEADLINE);
        vm.expectRevert(OrchidYieldAccount.WrongChain.selector);
        OrchidYieldAccount(payable(owner)).activate(EXIT, DEADLINE, signature);
    }

    function testRejectsAReplayedActivation() public {
        _delegate();
        bytes memory signature = _activation(OWNER_KEY, CHAIN, owner, address(implementation), EXIT, 0, DEADLINE);
        OrchidYieldAccount(payable(owner)).activate(EXIT, DEADLINE, signature);

        vm.expectRevert(OrchidYieldAccount.AlreadyActivated.selector);
        OrchidYieldAccount(payable(owner)).activate(EXIT, DEADLINE, signature);
    }

    function testKeepsTheFirstExitAfterAFreshlySignedActivation() public {
        _delegate();
        OrchidYieldAccount(payable(owner))
            .activate(EXIT, DEADLINE, _activation(OWNER_KEY, CHAIN, owner, address(implementation), EXIT, 0, DEADLINE));
        string memory other = "GA5ZSEJYB37JRC5AVCIA5MOP4RHTM335X2KGX3IHOJAPP5RE34K4KZVN";
        bytes memory signature = _activation(OWNER_KEY, CHAIN, owner, address(implementation), other, 1, DEADLINE);

        vm.expectRevert(OrchidYieldAccount.AlreadyActivated.selector);
        OrchidYieldAccount(payable(owner)).activate(other, DEADLINE, signature);
    }

    function testRejectsAnExpiredActivation() public {
        _delegate();
        bytes memory signature = _activation(OWNER_KEY, CHAIN, owner, address(implementation), EXIT, 0, DEADLINE);
        vm.warp(DEADLINE + 1);
        vm.expectRevert(OrchidYieldAccount.Expired.selector);
        OrchidYieldAccount(payable(owner)).activate(EXIT, DEADLINE, signature);
    }

    function testRejectsAnExitThatIsNotAStellarAccount() public {
        _delegate();
        string memory contractExit = "CA66Q2WFBND6V4UEB7RD4SAXSVIWMD6RA4X3U32ELVFGXV5PJK4T4VSZ";
        bytes memory signature =
            _activation(OWNER_KEY, CHAIN, owner, address(implementation), contractExit, 0, DEADLINE);
        vm.expectRevert(OrchidYieldAccount.InvalidExit.selector);
        OrchidYieldAccount(payable(owner)).activate(contractExit, DEADLINE, signature);
    }

    function testRefusesActivationOfTheImplementationItself() public {
        address self = address(implementation);
        bytes memory signature = _activation(OWNER_KEY, CHAIN, self, self, EXIT, 0, DEADLINE);
        vm.expectRevert(OrchidYieldAccount.NotDelegated.selector);
        implementation.activate(EXIT, DEADLINE, signature);
    }

    function testStoresStateInItsNamespace() public {
        _delegate();
        OrchidYieldAccount(payable(owner))
            .activate(EXIT, DEADLINE, _activation(OWNER_KEY, CHAIN, owner, address(implementation), EXIT, 0, DEADLINE));
        bytes32 slot = keccak256(abi.encode(uint256(keccak256("orchid.storage.YieldAccount")) - 1))
            & ~bytes32(uint256(0xff));

        _expect(uint256(_load(owner, slot)) == 1);
        _expect(_load(owner, bytes32(0)) == bytes32(0));
    }

    function _delegate() private {
        vm.signAndAttachDelegation(address(implementation), OWNER_KEY);
        (bool sent,) = payable(owner).call("");
        _expect(sent);
    }

    function _activation(
        uint256 key,
        uint256 chainId,
        address account,
        address delegate,
        string memory exit,
        uint256 accountNonce,
        uint256 deadline
    ) private pure returns (bytes memory) {
        bytes32 domain = keccak256(
            abi.encode(
                keccak256("EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)"),
                keccak256("OrchidYieldAccount"),
                keccak256("1"),
                chainId,
                account
            )
        );
        bytes32 activation = keccak256(
            abi.encode(
                keccak256("Activation(address implementation,string stellarExit,uint256 nonce,uint256 deadline)"),
                delegate,
                keccak256(bytes(exit)),
                accountNonce,
                deadline
            )
        );
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(key, keccak256(abi.encodePacked(hex"1901", domain, activation)));

        return abi.encodePacked(r, s, v);
    }

    function _load(address account, bytes32 slot) private view returns (bytes32 value) {
        (bool loaded, bytes memory word) =
            address(vm).staticcall(abi.encodeWithSignature("load(address,bytes32)", account, slot));
        _expect(loaded);
        value = abi.decode(word, (bytes32));
    }

    function _expect(bool condition) private pure {
        require(condition, "expectation failed");
    }
}
