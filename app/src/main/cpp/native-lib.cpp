#include <jni.h>
#include <cstdlib>
#include <cstring>
#include <string>
#include <vector>
#include "node.h"

namespace {

int StartNode(JNIEnv *env, jobjectArray arguments) {
    const jsize count = env->GetArrayLength(arguments);
    std::vector<std::string> values;
    std::vector<char*> argv;
    values.reserve(count);
    argv.reserve(count);
    for (jsize i = 0; i < count; ++i) {
        auto item = static_cast<jstring>(env->GetObjectArrayElement(arguments, i));
        const char *chars = env->GetStringUTFChars(item, nullptr);
        values.emplace_back(chars ? chars : "");
        if (chars) env->ReleaseStringUTFChars(item, chars);
        env->DeleteLocalRef(item);
    }
    for (auto &value : values) argv.push_back(value.data());
    return static_cast<jint>(node::Start(count, argv.data()));
}

}  // namespace

// Dipakai BotRuntimeService (0.4.0): Service adalah pemilik runtime Node.
extern "C" JNIEXPORT jint JNICALL
Java_site_serbatools_botduta_BotRuntimeService_startNodeWithArguments(
    JNIEnv *env, jobject, jobjectArray arguments) {
    return StartNode(env, arguments);
}

// Tetap disediakan untuk kompatibilitas dengan MainActivity versi lama.
extern "C" JNIEXPORT jint JNICALL
Java_site_serbatools_botduta_MainActivity_startNodeWithArguments(
    JNIEnv *env, jobject, jobjectArray arguments) {
    return StartNode(env, arguments);
}
