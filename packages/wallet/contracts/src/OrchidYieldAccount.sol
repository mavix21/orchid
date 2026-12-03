pragma solidity 0.8.30;

contract OrchidYieldAccount {
    struct AccountState {
        uint256 nonce;
        string stellarExit;
    }

    bytes32 private constant STATE_SLOT =
        keccak256(abi.encode(uint256(keccak256("orchid.storage.YieldAccount")) - 1)) & ~bytes32(uint256(0xff));

    bytes32 private constant DOMAIN_TYPEHASH =
        keccak256("EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)");

    bytes32 private constant ACTIVATION_TYPEHASH =
        keccak256("Activation(address implementation,string stellarExit,uint256 nonce,uint256 deadline)");

    bytes32 private constant NAME_HASH = keccak256("OrchidYieldAccount");

    bytes32 private constant VERSION_HASH = keccak256("1");

    uint256 private constant HALF_CURVE_ORDER = 0x7fffffffffffffffffffffffffffffff5d576e7357a4501ddfe92f46681b20a0;

    uint256 private constant STELLAR_ACCOUNT_LENGTH = 56;

    address public immutable implementation;
    uint256 public immutable chain;
    address public immutable usdc;
    address public immutable vault;
    address public immutable tokenMessenger;
    address public immutable messageTransmitter;

    event Activated(string stellarExit);

    error NotDelegated();
    error WrongChain();
    error Expired();
    error AlreadyActivated();
    error InvalidExit();
    error Unauthorized();

    constructor(
        uint256 chain_,
        address usdc_,
        address vault_,
        address tokenMessenger_,
        address messageTransmitter_
    ) {
        implementation = address(this);
        chain = chain_;
        usdc = usdc_;
        vault = vault_;
        tokenMessenger = tokenMessenger_;
        messageTransmitter = messageTransmitter_;
    }

    receive() external payable {}

    function activate(string calldata stellarExit_, uint256 deadline, bytes calldata signature) external {
        if (address(this) == implementation) revert NotDelegated();
        if (block.chainid != chain) revert WrongChain();
        if (block.timestamp > deadline) revert Expired();

        AccountState storage state = _state();

        if (bytes(state.stellarExit).length != 0) revert AlreadyActivated();
        if (!_isStellarAccount(bytes(stellarExit_))) revert InvalidExit();

        bytes32 structHash = keccak256(
            abi.encode(ACTIVATION_TYPEHASH, implementation, keccak256(bytes(stellarExit_)), state.nonce, deadline)
        );

        if (_signer(_typedDigest(structHash), signature) != address(this)) revert Unauthorized();

        state.stellarExit = stellarExit_;
        state.nonce += 1;

        emit Activated(stellarExit_);
    }

    function stellarExit() external view returns (string memory) {
        return _state().stellarExit;
    }

    function nonce() external view returns (uint256) {
        return _state().nonce;
    }

    function _state() private pure returns (AccountState storage state) {
        bytes32 slot = STATE_SLOT;
        assembly {
            state.slot := slot
        }
    }

    function _typedDigest(bytes32 structHash) private view returns (bytes32) {
        bytes32 domainSeparator =
            keccak256(abi.encode(DOMAIN_TYPEHASH, NAME_HASH, VERSION_HASH, block.chainid, address(this)));

        return keccak256(abi.encodePacked(hex"1901", domainSeparator, structHash));
    }

    function _signer(bytes32 digest, bytes calldata signature) private pure returns (address) {
        if (signature.length != 65) return address(0);

        bytes32 r = bytes32(signature[0:32]);
        bytes32 s = bytes32(signature[32:64]);
        uint8 v = uint8(signature[64]);

        if (uint256(s) > HALF_CURVE_ORDER || (v != 27 && v != 28)) return address(0);

        return ecrecover(digest, v, r, s);
    }

    function _isStellarAccount(bytes calldata strkey) private pure returns (bool) {
        if (strkey.length != STELLAR_ACCOUNT_LENGTH || strkey[0] != "G") return false;

        for (uint256 index = 1; index < STELLAR_ACCOUNT_LENGTH; index++) {
            bytes1 character = strkey[index];
            bool letter = character >= "A" && character <= "Z";
            bool digit = character >= "2" && character <= "7";

            if (!letter && !digit) return false;
        }

        return true;
    }
}
